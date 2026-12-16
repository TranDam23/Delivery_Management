// Hàng đợi (outbox) sự kiện blockchain và bộ gửi có khóa ví để tránh tranh nonce.

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { BlockchainTransactionStatus, type BlockchainEventType } from "@delivery/shared";
import type { Json } from "@delivery/database";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import {
  actorAddressForUser,
  BlockchainTransactionHashPersistenceError,
  BlockchainTransactionOutcomeUnknownError,
  BlockchainTransactionRevertedError,
  hashEventPayload,
  onChainEventIdFromDatabaseUuid,
  recordDeliveryEventOnChain,
  submitDeliveryEventOnChain,
  type RecordDeliveryEventResult,
} from "./record-event";
import { verifyStoredBlockchainEventIntegrity } from "./event-integrity";
import { getBlockchainOperatorIdentity, preflightBlockchainWrite } from "./provider";

/** Thông tin một mốc nghiệp vụ cần đưa vào hàng đợi. */
export interface QueueBlockchainEventParams {
  orderId: string;
  trackingCode: string;
  eventType: BlockchainEventType;
  /** users.id của người thực hiện nghiệp vụ. */
  performedBy: string;
  /** Dữ liệu nghiệp vụ của mốc; được lưu nguyên văn và băm để ghi lên chain. */
  payload: Record<string, unknown>;
}

/** Kết quả đưa vào hàng đợi: thành công, đang tắt hoặc lỗi. */
export type QueueBlockchainEventResult =
  | { status: "queued"; eventId: string }
  | { status: "disabled" }
  | { status: "enqueue_failed"; error: string };

// Các giao dịch dùng chung một ví operator; gửi song song sẽ tranh nonce.
let chainQueue: Promise<void> = Promise.resolve();

/** Cho biết hệ thống có được phép ghi blockchain hay không. */
export function isBlockchainWriteEnabled(): boolean {
  // Tắt mặc định cho tới GĐ5 Blockchain; bật bằng BLOCKCHAIN_WRITE_ENABLED=true.
  return process.env.BLOCKCHAIN_WRITE_ENABLED === "true";
}

/** Cho biết có đang chỉ cho ADMIN gửi thủ công hay không. */
export function isManualDispatchOnlyEnabled(): boolean {
  return process.env.BLOCKCHAIN_MANUAL_DISPATCH_ONLY === "true";
}

/**
 * Capability chỉ được cấp bởi manual Dispatcher.
 * Các API nghiệp vụ không thể vô tình gửi transaction khi manual-only được bật.
 */
export const MANUAL_DISPATCH_CONTEXT = Symbol("manual-blockchain-dispatch");

/** Dữ liệu cần để gửi một sự kiện đã nằm trong hàng đợi. */
export interface DispatchBlockchainEventParams {
  eventId: string;
  trackingCode: string;
  eventType: BlockchainEventType;
  performedBy: string;
  eventDataHash: string;
}

/** Kết quả của một lần gửi. */
export type DispatchBlockchainEventOutcome =
  | "confirmed"
  | "failed"
  | "skipped"
  | "unknown"
  | "submitted";

/** Thời gian giữ khóa gửi trước khi hết hạn. */
const DISPATCH_LOCK_LEASE_SECONDS = 120;

/** Tùy chọn gửi: chờ xong, quyền gửi thủ công, chỉ gửi không chờ receipt. */
interface DispatchBlockchainEventOptions {
  waitForCompletion?: boolean;
  authorization?: typeof MANUAL_DISPATCH_CONTEXT;
  submissionOnly?: boolean;
}

/** Kiểu client Supabase dùng để thao tác khóa. */
type BlockchainDispatchLockClient = ReturnType<typeof getSupabaseServiceClient>;

/** Thông tin khóa mà tiến trình hiện tại đang giữ. */
interface BlockchainDispatchLock {
  client: BlockchainDispatchLockClient;
  chainId: number;
  operatorAddress: string;
  ownerToken: string;
  eventId: string;
}

/** Giai đoạn hiện tại của lần gửi, quyết định cách xử lý khi lỗi. */
type DispatchPhase = "acquired" | "claimed" | "broadcasting" | "hash_persisted" | null;
/** Trạng thái cuối: confirmed hoặc failed. */
type FinalBlockchainTransactionStatus = Extract<
  BlockchainTransactionStatus,
  typeof BlockchainTransactionStatus.CONFIRMED | typeof BlockchainTransactionStatus.FAILED
>;

/** Nhả khóa khi lỗi xảy ra trước lúc gửi giao dịch, nên gửi lại là an toàn. */
async function releasePreBroadcastLock(
  client: BlockchainDispatchLockClient,
  lock: BlockchainDispatchLock,
  tryClaimedPhase: boolean,
  reason: string,
): Promise<boolean> {
  const releaseAttempts = tryClaimedPhase
    ? [
        { eventId: lock.eventId, phase: "claimed" },
        { eventId: null, phase: "acquired" },
      ]
    : [{ eventId: null, phase: "acquired" }];

  for (const attempt of releaseAttempts) {
    try {
      const { data, error } = await client.rpc("release_blockchain_dispatch_lock", {
        p_chain_id: lock.chainId,
        p_operator_address: lock.operatorAddress,
        p_owner_token: lock.ownerToken,
        p_event_id: attempt.eventId,
        p_transaction_hash: null,
        p_reason: reason,
      });
      if (error) {
        console.error("Releasing pre-broadcast Blockchain Dispatcher lock failed", {
          eventId: lock.eventId,
          phase: attempt.phase,
          error,
        });
      } else if (data === true) {
        return true;
      }
    } catch (error) {
      console.error("Releasing pre-broadcast Blockchain Dispatcher lock threw", {
        eventId: lock.eventId,
        phase: attempt.phase,
        error,
      });
    }
  }

  console.error("No safe pre-broadcast release condition matched the Blockchain Dispatcher lock", {
    eventId: lock.eventId,
  });
  return false;
}

/** Ghi trạng thái cuối và số khối vào database sau khi đã kiểm chứng receipt. */
async function finalizeVerifiedEvent(
  lock: BlockchainDispatchLock,
  expectedTransactionHash: string,
  finalTransactionHash: string,
  finalStatus: FinalBlockchainTransactionStatus,
  blockNumber: number,
  chainTimestamp: string | null,
): Promise<boolean> {
  if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) {
    console.error("Refusing to finalize Blockchain event with an invalid receipt block number", {
      eventId: lock.eventId,
      blockNumber,
    });
    return false;
  }

  try {
    const { data, error } = await lock.client.rpc("finalize_blockchain_dispatch_event", {
      p_chain_id: lock.chainId,
      p_operator_address: lock.operatorAddress,
      p_event_id: lock.eventId,
      p_expected_transaction_hash: expectedTransactionHash,
      p_final_transaction_hash: finalTransactionHash,
      p_final_status: finalStatus,
      p_block_number: blockNumber,
      p_chain_timestamp: chainTimestamp,
      p_owner_token: lock.ownerToken,
    });
    if (error) {
      console.error("Finalizing receipt-verified Blockchain event failed", {
        eventId: lock.eventId,
        expectedTransactionHash,
        finalTransactionHash,
        finalStatus,
        error,
      });
      return false;
    }
    if (data !== true) {
      console.error("Receipt finalization RPC did not confirm the Outbox and lock transition", {
        eventId: lock.eventId,
        expectedTransactionHash,
        finalTransactionHash,
        finalStatus,
      });
    }
    return data === true;
  } catch (error) {
    console.error("Finalizing receipt-verified Blockchain event threw", {
      eventId: lock.eventId,
      expectedTransactionHash,
      finalTransactionHash,
      finalStatus,
      error,
    });
    return false;
  }
}

/** Chuyển khóa sang chờ xem xét thủ công khi không chắc giao dịch đã gửi hay chưa. */
async function markDispatchLockForManualReview(
  lock: BlockchainDispatchLock,
  phases: readonly ("broadcasting" | "hash_persisted")[],
  reason: string,
): Promise<boolean> {
  for (const phase of phases) {
    try {
      const { data, error } = await lock.client.rpc("transition_blockchain_dispatch_lock", {
        p_chain_id: lock.chainId,
        p_operator_address: lock.operatorAddress,
        p_owner_token: lock.ownerToken,
        p_event_id: lock.eventId,
        p_expected_phase: phase,
        p_next_phase: "manual_review",
        p_transaction_hash: null,
        p_reason: reason,
      });
      if (error) {
        console.error("Moving Blockchain Dispatcher lock to manual review failed", {
          eventId: lock.eventId,
          phase,
          error,
        });
      } else if (data === true) {
        return true;
      }
    } catch (error) {
      console.error("Moving Blockchain Dispatcher lock to manual review threw", {
        eventId: lock.eventId,
        phase,
        error,
      });
    }
  }

  console.error("No safe manual-review transition matched the Blockchain Dispatcher lock", {
    eventId: lock.eventId,
    phases,
  });
  return false;
}

/**
 * Gia hạn khóa định kỳ trong lúc chờ giao dịch.
 * Trả về hàm dừng gia hạn.
 */
function startDispatchLockLeaseRenewal(lock: BlockchainDispatchLock): () => void {
  let stopped = false;
  let renewalInFlight = false;
  const timer = setInterval(() => {
    if (stopped || renewalInFlight) return;
    renewalInFlight = true;
    void (async () => {
      try {
        const { data, error } = await lock.client.rpc("acquire_blockchain_dispatch_lock", {
          p_chain_id: lock.chainId,
          p_operator_address: lock.operatorAddress,
          p_owner_token: lock.ownerToken,
          p_lease_seconds: DISPATCH_LOCK_LEASE_SECONDS,
        });
        if (
          !error
          && isJsonObject(data)
          && data.acquired === true
          && data.state === "active"
          && data.phase === "acquired"
          && data.event_id === null
          && data.transaction_hash === null
        ) {
          stopped = true;
          clearInterval(timer);
          try {
            const { data: released, error: releaseError } = await lock.client.rpc(
              "release_blockchain_dispatch_lock",
              {
                p_chain_id: lock.chainId,
                p_operator_address: lock.operatorAddress,
                p_owner_token: lock.ownerToken,
                p_event_id: null,
                p_transaction_hash: null,
                p_reason: "Receipt was finalized while the worker was waiting",
              },
            );
            if (releaseError || released !== true) {
              console.error("Releasing stale post-finalization lease failed", {
                eventId: lock.eventId,
                releaseError: releaseError ?? "Release RPC did not confirm",
              });
            }
          } catch (releaseError) {
            console.error("Releasing stale post-finalization lease failed", {
              eventId: lock.eventId,
              releaseError,
            });
          }
          return;
        }
        if (
          !stopped
          && (
            error
            || !isJsonObject(data)
            || data.acquired !== true
            || data.state !== "active"
            || data.event_id !== lock.eventId
            || (data.phase !== "broadcasting" && data.phase !== "hash_persisted")
          )
        ) {
          console.error("Blockchain Dispatcher lease renewal was not confirmed", {
            eventId: lock.eventId,
            error,
          });
        }
      } catch (error) {
        if (!stopped) {
          console.error("Blockchain Dispatcher lease renewal threw", {
            eventId: lock.eventId,
            error,
          });
        }
      } finally {
        renewalInFlight = false;
      }
    })();
  }, 40_000);

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

/**
 * Dispatches an event that has already been durably inserted into
 * blockchain_events (for example by a database transaction).
 */
export async function dispatchBlockchainEvent(
  params: DispatchBlockchainEventParams,
  options?: DispatchBlockchainEventOptions,
): Promise<boolean | DispatchBlockchainEventOutcome> {
  if (!isBlockchainWriteEnabled()) return false;
  if (isManualDispatchOnlyEnabled() && options?.authorization !== MANUAL_DISPATCH_CONTEXT) {
    return false;
  }

  await verifyStoredBlockchainEventIntegrity(params.eventId, params.eventDataHash);

  /** Toàn bộ một lần gửi: lấy khóa, nhận sự kiện, gửi giao dịch rồi chốt trạng thái. */
  const job = async (): Promise<DispatchBlockchainEventOutcome> => {
    let lock: BlockchainDispatchLock | null = null;
    let phase: DispatchPhase = null;
    /** Đọc giai đoạn hiện tại của lần gửi. */
    const getCurrentPhase = (): DispatchPhase => phase;
    let claimMayHaveCommitted = false;
    let broadcastMayHaveCommitted = false;

    try {
      await preflightBlockchainWrite();
      const client = getSupabaseServiceClient();
      const performedByAddress = actorAddressForUser(params.performedBy);
      onChainEventIdFromDatabaseUuid(params.eventId);

      const identity = getBlockchainOperatorIdentity();
      const ownerToken = randomUUID();
      lock = {
        client,
        chainId: identity.chainId,
        operatorAddress: identity.operatorAddress,
        ownerToken,
        eventId: params.eventId,
      };

      const { data: acquiredLock, error: acquireError } = await client.rpc(
        "acquire_blockchain_dispatch_lock",
        {
          p_chain_id: identity.chainId,
          p_operator_address: identity.operatorAddress,
          p_owner_token: ownerToken,
          p_lease_seconds: DISPATCH_LOCK_LEASE_SECONDS,
        },
      );
      if (acquireError) {
        console.error("Acquiring Blockchain Dispatcher lock failed", {
          eventId: params.eventId,
          acquireError,
        });
        const released = await releasePreBroadcastLock(
          client,
          lock,
          false,
          "Acquire response was unsuccessful before any broadcast attempt",
        );
        lock = null;
        phase = null;
        return released ? "failed" : "unknown";
      }

      if (!isJsonObject(acquiredLock) || acquiredLock.acquired !== true) {
        lock = null;
        phase = null;
        return "skipped";
      }

      if (
        acquiredLock.state !== "active" ||
        acquiredLock.phase !== "acquired" ||
        acquiredLock.event_id !== null ||
        acquiredLock.transaction_hash !== null
      ) {
        console.error("Acquired Blockchain Dispatcher lock returned an invalid state", {
          eventId: params.eventId,
          acquiredLock,
        });
        const released = await releasePreBroadcastLock(
          client,
          lock,
          false,
          "Invalid acquire response before any broadcast attempt",
        );
        lock = null;
        phase = null;
        return released ? "failed" : "unknown";
      }
      phase = "acquired";

      claimMayHaveCommitted = true;
      const { data: claimed, error: claimError } = await client.rpc(
        "transition_blockchain_dispatch_lock",
        {
          p_chain_id: identity.chainId,
          p_operator_address: identity.operatorAddress,
          p_owner_token: ownerToken,
          p_event_id: params.eventId,
          p_expected_phase: "acquired",
          p_next_phase: "claimed",
          p_transaction_hash: null,
          p_reason: null,
        },
      );
      if (claimError) {
        console.error("Atomically claiming Blockchain Outbox event failed", {
          eventId: params.eventId,
          claimError,
        });
        const released = await releasePreBroadcastLock(
          client,
          lock,
          true,
          "Atomic claim response was uncertain; no broadcast was attempted",
        );
        if (!released) {
          console.error("Atomic claim outcome and lock cleanup could not be confirmed", {
            eventId: params.eventId,
          });
        }
        lock = null;
        phase = null;
        return "unknown";
      }

      if (claimed !== true) {
        claimMayHaveCommitted = false;
        const released = await releasePreBroadcastLock(
          client,
          lock,
          false,
          "Atomic Outbox claim did not succeed before broadcast",
        );
        lock = null;
        phase = null;
        return released ? "skipped" : "unknown";
      }
      phase = "claimed";
      claimMayHaveCommitted = false;

      broadcastMayHaveCommitted = true;
      const { data: broadcasting, error: broadcastingError } = await client.rpc(
        "transition_blockchain_dispatch_lock",
        {
          p_chain_id: identity.chainId,
          p_operator_address: identity.operatorAddress,
          p_owner_token: ownerToken,
          p_event_id: params.eventId,
          p_expected_phase: "claimed",
          p_next_phase: "broadcasting",
          p_transaction_hash: null,
          p_reason: null,
        },
      );
      if (broadcastingError) {
        console.error("Entering Blockchain broadcast phase failed", {
          eventId: params.eventId,
          broadcastingError,
        });
        const released = await releasePreBroadcastLock(
          client,
          lock,
          true,
          "Broadcast gate response was uncertain; this worker did not call Polygon",
        );
        if (!released) {
          await markDispatchLockForManualReview(
            lock,
            ["broadcasting"],
            "Broadcast gate response was uncertain and Polygon was not called by this worker",
          );
        }
        lock = null;
        phase = null;
        return "unknown";
      }
      if (broadcasting !== true) {
        const released = await releasePreBroadcastLock(
          client,
          lock,
          true,
          "Broadcast gate was not acquired; no Polygon call was made",
        );
        lock = null;
        phase = null;
        return released ? "failed" : "unknown";
      }
      phase = "broadcasting";
      broadcastMayHaveCommitted = false;

      const stopLeaseRenewal = startDispatchLockLeaseRenewal(lock);
      const submissionParams = {
        dbEventId: params.eventId,
        trackingCode: params.trackingCode,
        eventType: params.eventType,
        performedByAddress,
        eventDataHash: params.eventDataHash,
        onSubmitted: async (transactionHash: string) => {
          const { data, error } = await client.rpc("transition_blockchain_dispatch_lock", {
            p_chain_id: identity.chainId,
            p_operator_address: identity.operatorAddress,
            p_owner_token: ownerToken,
            p_event_id: params.eventId,
            p_expected_phase: "broadcasting",
            p_next_phase: "hash_persisted",
            p_transaction_hash: transactionHash,
            p_reason: null,
          });
          if (error) throw error;
          if (data !== true) {
            throw new Error("Atomic transaction hash persistence was not confirmed");
          }
          phase = "hash_persisted";
        },
      };

      if (options?.submissionOnly) {
        try {
          await submitDeliveryEventOnChain(submissionParams);
        } finally {
          stopLeaseRenewal();
        }
        if (getCurrentPhase() !== "hash_persisted") {
          throw new Error("Submission returned without atomically persisting its transaction hash");
        }
        lock = null;
        phase = null;
        return "submitted";
      }

      let result: RecordDeliveryEventResult;
      try {
        result = await recordDeliveryEventOnChain(submissionParams);
      } finally {
        stopLeaseRenewal();
      }

      const finalized = await finalizeVerifiedEvent(
        lock,
        result.submittedTransactionHash,
        result.transactionHash,
        BlockchainTransactionStatus.CONFIRMED,
        result.blockNumber,
        result.chainTimestamp,
      );
      if (!finalized) {
        await markDispatchLockForManualReview(
          lock,
          ["hash_persisted"],
          "Receipt was verified but atomic Outbox finalization could not be confirmed",
        );
        lock = null;
        phase = null;
        return "unknown";
      }

      lock = null;
      phase = null;
      return "confirmed";
    } catch (dispatchError) {
      const currentPhase = getCurrentPhase();
      console.error("Blockchain Dispatcher flow failed", {
        eventId: params.eventId,
        dispatchError,
      });
      if (
        dispatchError instanceof BlockchainTransactionRevertedError
        && lock
        && dispatchError.blockNumber !== null
      ) {
        const finalized = await finalizeVerifiedEvent(
          lock,
          dispatchError.submittedTransactionHash,
          dispatchError.transactionHash,
          BlockchainTransactionStatus.FAILED,
          dispatchError.blockNumber,
          null,
        );
        if (finalized) {
          lock = null;
          phase = null;
          return "failed";
        }
        await markDispatchLockForManualReview(
          lock,
          ["hash_persisted"],
          "Reverted receipt was verified but atomic Outbox finalization could not be confirmed",
        );
        lock = null;
        phase = null;
        return "unknown";
      }

      if (lock) {
        if (currentPhase === "broadcasting" || currentPhase === "hash_persisted") {
          const phases = currentPhase === "broadcasting"
            ? ["broadcasting", "hash_persisted"] as const
            : ["hash_persisted", "broadcasting"] as const;
          const marked = await markDispatchLockForManualReview(
            lock,
            phases,
            dispatchError instanceof BlockchainTransactionHashPersistenceError
              ? `Transaction ${dispatchError.transactionHash} was submitted but atomic hash persistence was not confirmed`
              : dispatchError instanceof BlockchainTransactionOutcomeUnknownError
                ? "Transaction submission or receipt outcome is unknown"
                : "Dispatcher failed after entering the broadcast boundary; outcome requires review",
          );
          if (!marked) {
            console.error("Blockchain transaction outcome remains unresolved in the Dispatcher lock", {
              eventId: params.eventId,
              phase: currentPhase,
            });
          }
        } else {
          const released = await releasePreBroadcastLock(
            lock.client,
            lock,
            currentPhase === "claimed" || claimMayHaveCommitted || broadcastMayHaveCommitted,
            "Dispatcher failed before any confirmed Polygon submission",
          );
          if (!released && broadcastMayHaveCommitted) {
            await markDispatchLockForManualReview(
              lock,
              ["broadcasting"],
              "Broadcast transition may have committed; no Polygon call was made by this worker",
            );
          } else if (!released) {
            console.error("Blockchain Dispatcher lock cleanup was not confirmed", {
              eventId: params.eventId,
              phase: currentPhase,
            });
          }
        }
      }
      return "unknown";
    }
  };

  const previousQueue = chainQueue;
  let releaseJob: (() => void) | undefined;
  let rejectJob: ((reason?: unknown) => void) | undefined;
  const jobGate = new Promise<void>((resolve, reject) => {
    releaseJob = resolve;
    rejectJob = reject;
  });
  const queuedJob = previousQueue.then(
    () => jobGate.then(job),
    () => jobGate.then(job),
  );
  const settledJob = queuedJob.then(
    () => undefined,
    () => undefined,
  );

  if (options?.waitForCompletion) {
    chainQueue = settledJob;
    releaseJob?.();
    return queuedJob;
  }

  try {
    after(() => {
      releaseJob?.();
      return settledJob;
    });
  } catch (error) {
    rejectJob?.(error);
    chainQueue = settledJob;
    console.error("Scheduling blockchain event failed", { eventId: params.eventId, error });
    return false;
  }

  chainQueue = settledJob;
  return true;
}

/** Kiểm tra giá trị JSON là object. */
function isJsonObject(value: Json | null): value is { [key: string]: Json | undefined } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Materializes the hash for an outbox row created with an immutable payload
 * snapshot. This does not dispatch the event.
 */
export async function materializeDeliveryEventOutbox(deliveryEventId: string): Promise<boolean> {
  const client = getSupabaseServiceClient();
  const { data: outbox, error: lookupError } = await client
    .from("blockchain_events")
    .select("id, event_payload")
    .filter("delivery_event_id", "eq", deliveryEventId)
    .eq("tx_status", BlockchainTransactionStatus.PENDING)
    .is("transaction_hash", null)
    .not("event_payload", "is", null)
    .is("event_data_hash", null)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (!outbox) return false;
  if (!isJsonObject(outbox.event_payload)) {
    throw new Error(`Blockchain outbox ${outbox.id} has an invalid event payload snapshot`);
  }

  const { hash } = hashEventPayload(outbox.event_payload);
  const { data: updated, error: updateError } = await client.rpc(
    "materialize_delivery_event_outbox_hash",
    {
      p_delivery_event_id: deliveryEventId,
      p_expected_payload: outbox.event_payload,
      p_computed_hash: hash,
    },
  );
  if (updateError) throw updateError;
  return updated === true;
}

/**
 * Ghi mốc vào blockchain_events với tx_status = pending.
 * Giao dịch chỉ được gửi bởi admin Dispatcher sau khi kiểm tra timeline.
 */
export async function queueBlockchainEvent(
  params: QueueBlockchainEventParams,
): Promise<QueueBlockchainEventResult> {
  if (!isBlockchainWriteEnabled()) return { status: "disabled" };

  const supabase = getSupabaseServiceClient();
  const { payload, hash } = hashEventPayload({
    ...params.payload,
    orderId: params.orderId,
    trackingCode: params.trackingCode,
    eventType: params.eventType,
    performedBy: params.performedBy,
  });

  const { data: row, error } = await supabase
    .from("blockchain_events")
    .insert({
      order_id: params.orderId,
      event_type: params.eventType,
      event_data_hash: hash,
      event_payload: payload as Json,
      performed_by: params.performedBy,
      tx_status: BlockchainTransactionStatus.PENDING,
    })
    .select("id")
    .single();
  if (error || !row) {
    console.error("queueBlockchainEvent insert failed", error);
    return { status: "enqueue_failed", error: error?.message ?? "No event row was returned" };
  }

  return { status: "queued", eventId: row.id };
}
