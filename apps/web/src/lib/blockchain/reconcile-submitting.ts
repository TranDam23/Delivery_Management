// Đối soát các sự kiện đã gửi (submitting) bằng receipt để chốt confirmed hoặc failed.

import { isAddress } from "ethers";
import { BlockchainTransactionStatus } from "@delivery/shared";
import { actorAddressForUser } from "@/lib/blockchain/record-event";
import { getBlockchainReadOnlyProvider } from "@/lib/blockchain/provider";
import { verifyDeliveryEventReceipt } from "@/lib/blockchain/verify-receipt";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Sự kiện đã có transaction hash, đang chờ xác nhận. */
interface SubmittingBlockchainEvent {
  id: string;
  transaction_hash: string;
  event_type: string | null;
  performed_by: string | null;
  event_data_hash: string | null;
  orders: { tracking_code: string } | { tracking_code: string }[] | null;
}

/** Bộ đếm kết quả đối soát. */
export interface ReconciliationSummary {
  confirmed: number;
  failed: number;
  pending: number;
  errors: number;
  unknown: number;
}

/** Kết quả đối soát của một sự kiện. */
export interface ReconciliationEventResult {
  eventId: string;
  outcome: "confirmed" | "failed" | "pending" | "error" | "unknown";
  reason?: string;
}

/** Kết quả của cả lượt đối soát. */
export interface BlockchainReconciliationResult {
  status: "processed" | "unavailable";
  summary: ReconciliationSummary;
  events: ReconciliationEventResult[];
  submittingWithoutHash: {
    count: number | null;
    eventIds: string[];
  };
  remainingSubmittingWithHash: number | null;
  infrastructureError: {
    message: string;
    httpStatus: 500 | 503;
  } | null;
}

/** Tạo kết quả rỗng ban đầu. */
function createResult(): BlockchainReconciliationResult {
  return {
    status: "processed",
    summary: {
      confirmed: 0,
      failed: 0,
      pending: 0,
      errors: 0,
      unknown: 0,
    },
    events: [],
    submittingWithoutHash: {
      count: null,
      eventIds: [],
    },
    remainingSubmittingWithHash: null,
    infrastructureError: null,
  };
}

/** Đánh dấu lượt đối soát không chạy được do lỗi hạ tầng. */
function setInfrastructureError(
  result: BlockchainReconciliationResult,
  message: string,
  httpStatus: 500 | 503,
): BlockchainReconciliationResult {
  result.status = "unavailable";
  result.infrastructureError = { message, httpStatus };
  return result;
}

/** Lấy mã đơn của sự kiện. */
function getTrackingCode(event: SubmittingBlockchainEvent): string | null {
  if (Array.isArray(event.orders)) return event.orders[0]?.tracking_code ?? null;
  return event.orders?.tracking_code ?? null;
}

/** Thêm kết quả một sự kiện và cập nhật bộ đếm. */
function addEventResult(
  result: BlockchainReconciliationResult,
  eventResult: ReconciliationEventResult,
): void {
  result.events.push(eventResult);
  if (eventResult.outcome === "error") {
    result.summary.errors += 1;
  } else {
    result.summary[eventResult.outcome] += 1;
  }
}

/** Đọc receipt, kiểm chứng và chốt trạng thái cho một sự kiện. */
async function reconcileEvent(
  supabase: ReturnType<typeof getSupabaseServiceClient>,
  event: SubmittingBlockchainEvent,
  provider: ReturnType<typeof getBlockchainReadOnlyProvider>,
  contractAddress: string,
): Promise<ReconciliationEventResult> {
  const trackingCode = getTrackingCode(event);
  if (
    !event.transaction_hash
    || !trackingCode
    || !event.event_type
    || !event.performed_by
    || !event.event_data_hash
  ) {
    console.error("Submitting Blockchain event is missing receipt verification data", {
      eventId: event.id,
    });
    return { eventId: event.id, outcome: "error", reason: "missing_verification_data" };
  }

  let performedByAddress: string;
  try {
    performedByAddress = actorAddressForUser(event.performed_by);
  } catch (mappingError) {
    console.error("Mapping Blockchain performed_by to actor address failed", {
      eventId: event.id,
      mappingError,
    });
    return { eventId: event.id, outcome: "error", reason: "actor_mapping_failed" };
  }

  let receipt;
  try {
    receipt = await provider.getTransactionReceipt(event.transaction_hash);
  } catch (rpcError) {
    console.error("Reading Polygon transaction receipt failed", {
      eventId: event.id,
      transactionHash: event.transaction_hash,
      rpcError,
    });
    return { eventId: event.id, outcome: "error", reason: "receipt_rpc_error" };
  }

  if (!receipt) {
    return { eventId: event.id, outcome: "pending", reason: "receipt_not_found" };
  }

  if (!Number.isSafeInteger(receipt.blockNumber) || receipt.blockNumber < 0) {
    console.error("Polygon transaction receipt returned an invalid block number", {
      eventId: event.id,
      transactionHash: event.transaction_hash,
      blockNumber: receipt.blockNumber,
    });
    return { eventId: event.id, outcome: "unknown", reason: "invalid_block_number" };
  }

  const verification = verifyDeliveryEventReceipt(receipt, {
    dbEventId: event.id,
    transactionHash: event.transaction_hash,
    trackingCode,
    eventType: event.event_type,
    performedByAddress,
    eventDataHash: event.event_data_hash,
    contractAddress,
  });

  if (
    verification.status === "invalid_receipt"
    || verification.status === "wrong_contract"
    || verification.status === "invalid_log"
  ) {
    console.error("Polygon receipt could not prove the expected DeliveryTracking event", {
      eventId: event.id,
      transactionHash: event.transaction_hash,
      verification: verification.status,
    });
    return { eventId: event.id, outcome: "unknown", reason: verification.status };
  }

  const nextStatus = verification.status === "verified"
    ? BlockchainTransactionStatus.CONFIRMED
    : verification.status === "reverted"
      ? BlockchainTransactionStatus.FAILED
      : null;
  if (!nextStatus) {
    return { eventId: event.id, outcome: "unknown", reason: "unrecognized_receipt_status" };
  }

  let chainTimestamp: string | undefined;
  if (verification.status === "verified") {
    try {
      const block = await provider.getBlock(receipt.blockNumber);
      if (
        !block
        || typeof block.timestamp !== "number"
        || !Number.isFinite(block.timestamp)
        || block.timestamp < 0
      ) {
        throw new Error("Block timestamp is unavailable or invalid");
      }
      chainTimestamp = new Date(block.timestamp * 1000).toISOString();
    } catch (blockError) {
      console.error("Reading confirmed transaction block timestamp failed", {
        eventId: event.id,
        transactionHash: event.transaction_hash,
        blockError,
      });
      return { eventId: event.id, outcome: "error", reason: "block_timestamp_unavailable" };
    }
  }

  const { data: finalized, error: finalizeError } = await supabase.rpc(
    "finalize_blockchain_dispatch_event",
    {
      p_chain_id: 80002,
      p_operator_address: null,
      p_event_id: event.id,
      p_expected_transaction_hash: event.transaction_hash,
      p_final_transaction_hash: event.transaction_hash,
      p_final_status: nextStatus,
      p_block_number: receipt.blockNumber,
      p_chain_timestamp: chainTimestamp ?? null,
      p_owner_token: null,
    },
  );

  if (finalizeError || finalized !== true) {
    console.error("Atomic Blockchain reconciliation finalization failed", {
      eventId: event.id,
      transactionHash: event.transaction_hash,
      nextStatus,
      reason: finalizeError ?? "No matching submitting Outbox row and dispatch lock were finalized",
    });
    return { eventId: event.id, outcome: "error", reason: "finalization_failed" };
  }

  return {
    eventId: event.id,
    outcome: nextStatus === BlockchainTransactionStatus.CONFIRMED ? "confirmed" : "failed",
  };
}

/**
 * Reconciles at most ten SUBMITTING events with hashes. It never submits or
 * retries transactions; uncertain outcomes remain SUBMITTING.
 */
export async function reconcileSubmittingBlockchainEvents(): Promise<BlockchainReconciliationResult> {
  const result = createResult();
  const supabase = getSupabaseServiceClient();
  const contractAddress = process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS;
  if (!contractAddress || !isAddress(contractAddress)) {
    console.error("DeliveryTracking contract address is missing or invalid");
    return setInfrastructureError(
      result,
      "Địa chỉ DeliveryTracking contract không hợp lệ.",
      503,
    );
  }

  const [hashedLookup, missingHashLookup] = await Promise.all([
    supabase
      .from("blockchain_events")
      .select("id, transaction_hash, event_type, performed_by, event_data_hash, orders(tracking_code)", {
        count: "exact",
      })
      .eq("tx_status", BlockchainTransactionStatus.SUBMITTING)
      .not("transaction_hash", "is", null)
      .order("created_at", { ascending: true })
      .limit(10),
    supabase
      .from("blockchain_events")
      .select("id", { count: "exact" })
      .eq("tx_status", BlockchainTransactionStatus.SUBMITTING)
      .is("transaction_hash", null)
      .order("created_at", { ascending: true })
      .limit(10),
  ]);

  if (hashedLookup.error) {
    console.error("Loading submitting Blockchain events failed", {
      lookupError: hashedLookup.error,
    });
    return setInfrastructureError(
      result,
      "Không thể tải Blockchain events đang submitting.",
      500,
    );
  }
  if (missingHashLookup.error) {
    console.error("Loading submitting Blockchain events without hashes failed", {
      lookupError: missingHashLookup.error,
    });
    return setInfrastructureError(
      result,
      "Không thể kiểm tra Blockchain events submitting không có transaction hash.",
      500,
    );
  }
  if (hashedLookup.count === null || missingHashLookup.count === null) {
    console.error("Counting submitting Blockchain events returned no count");
    return setInfrastructureError(
      result,
      "Không thể đếm Blockchain events đang submitting.",
      500,
    );
  }

  const events = (hashedLookup.data ?? []) as SubmittingBlockchainEvent[];
  const eventsWithoutHash = missingHashLookup.data ?? [];
  result.submittingWithoutHash = {
    count: missingHashLookup.count,
    eventIds: eventsWithoutHash.map((event) => event.id),
  };
  result.remainingSubmittingWithHash = hashedLookup.count;

  if (events.length === 0) return result;

  let provider: ReturnType<typeof getBlockchainReadOnlyProvider>;
  try {
    provider = getBlockchainReadOnlyProvider();
  } catch (providerError) {
    console.error("Creating read-only Polygon Amoy provider failed", { providerError });
    return setInfrastructureError(result, "Không thể kết nối Polygon Amoy RPC.", 503);
  }

  let network;
  try {
    network = await provider.getNetwork();
  } catch (networkError) {
    console.error("Reading Polygon Amoy network failed", { networkError });
    return setInfrastructureError(result, "Không thể xác minh mạng Polygon Amoy.", 503);
  }
  if (network.chainId !== 80002n) {
    console.error("Unexpected Blockchain network", {
      expectedChainId: 80002,
      actualChainId: network.chainId.toString(),
    });
    return setInfrastructureError(result, "RPC không trỏ tới Polygon Amoy.", 503);
  }

  for (const event of events) {
    let eventResult: ReconciliationEventResult;
    try {
      eventResult = await reconcileEvent(supabase, event, provider, contractAddress);
    } catch (eventError) {
      console.error("Unexpected Blockchain reconciliation error", {
        eventId: event.id,
        eventError,
      });
      eventResult = { eventId: event.id, outcome: "error", reason: "unexpected_error" };
    }
    addEventResult(result, eventResult);
  }

  const { count: remainingCount, error: remainingError } = await supabase
    .from("blockchain_events")
    .select("id", { count: "exact", head: true })
    .eq("tx_status", BlockchainTransactionStatus.SUBMITTING)
    .not("transaction_hash", "is", null);

  if (remainingError || remainingCount === null) {
    console.error("Counting remaining submitting Blockchain events failed", {
      remainingError: remainingError ?? "Count was not returned",
    });
    result.remainingSubmittingWithHash = null;
    return setInfrastructureError(
      result,
      "Không thể kiểm tra Blockchain events submitting còn lại.",
      500,
    );
  }

  result.remainingSubmittingWithHash = remainingCount;
  return result;
}
