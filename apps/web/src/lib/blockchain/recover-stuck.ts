// Khôi phục sự kiện bị kẹt ở submitting mà không có transaction hash.

import { isAddress } from "ethers";
import { BlockchainTransactionStatus } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import {
  getBlockchainReadOnlyContract,
  getBlockchainReadOnlyProvider,
} from "@/lib/blockchain/provider";
import { actorAddressForUser, onChainEventIdFromDatabaseUuid } from "@/lib/blockchain/record-event";
import { verifyDeliveryEventReceipt } from "@/lib/blockchain/verify-receipt";

/** Số sự kiện tối đa tự khôi phục mỗi lượt. */
const MAX_AUTO_RECOVERIES_PER_RUN = 5;
/** Mẫu transaction hash hợp lệ. */
const TX_HASH_PATTERN = /^0x[0-9a-f]{64}$/i;

/** Sự kiện kẹt kèm trạng thái khóa gửi. */
export interface HashlessSubmittingEvent {
  id: string;
  trackingCode: string | null;
  eventType: string;
  createdAt: string;
  lockState: string | null;
  lockPhase: string | null;
}

/** Kết quả khôi phục một sự kiện. */
export interface RecoveryOutcome {
  eventId: string;
  outcome: "requeued" | "hash_attached" | "needs_transaction_hash" | "skipped" | "error";
  reason?: string;
}

/** Dòng dữ liệu đọc từ bảng blockchain_events. */
type EventRow = {
  id: string;
  event_type: string;
  event_data_hash: string | null;
  performed_by: string | null;
  created_at: string;
  orders: { tracking_code: string } | { tracking_code: string }[] | null;
};

/** Lấy mã đơn từ dòng dữ liệu. */
function trackingCodeOf(row: EventRow): string | null {
  return Array.isArray(row.orders) ? row.orders[0]?.tracking_code ?? null : row.orders?.tracking_code ?? null;
}

/** Các cột cần đọc. */
const EVENT_SELECT = "id, event_type, event_data_hash, performed_by, created_at, orders(tracking_code)";

/** Event submitting không có transaction hash: không rõ giao dịch đã lên chain hay chưa. */
export async function listHashlessSubmittingEvents(limit = 20): Promise<HashlessSubmittingEvent[]> {
  const supabase = getSupabaseServiceClient();
  const { data, error } = await supabase.from("blockchain_events")
    .select(EVENT_SELECT)
    .eq("tx_status", BlockchainTransactionStatus.SUBMITTING)
    .is("transaction_hash", null)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as EventRow[];
  if (rows.length === 0) return [];

  // Bảng khóa chưa có trong kiểu Database sinh tự động nên khai báo kiểu tối thiểu ở đây.
  const lockTable = supabase as unknown as {
    from: (table: string) => {
      select: (columns: string) => {
        in: (column: string, values: string[]) => Promise<{
          data: Array<{ event_id: string; state: string; phase: string }> | null;
          error: { message: string } | null;
        }>;
      };
    };
  };
  const { data: locks, error: lockError } = await lockTable.from("blockchain_dispatch_locks")
    .select("event_id, state, phase")
    .in("event_id", rows.map((row) => row.id));
  if (lockError) throw new Error(lockError.message);
  const lockByEvent = new Map((locks ?? []).map((lock) => [lock.event_id, lock]));

  return rows.map((row) => ({
    id: row.id,
    trackingCode: trackingCodeOf(row),
    eventType: row.event_type,
    createdAt: row.created_at,
    lockState: lockByEvent.get(row.id)?.state ?? null,
    lockPhase: lockByEvent.get(row.id)?.phase ?? null,
  }));
}

/** Đổi thông báo lỗi của database thành mã lý do. */
function mapRpcError(message: string): string {
  if (message.includes("DISPATCH_IN_PROGRESS")) return "dispatch_in_progress";
  if (message.includes("RECOVERY_TOO_RECENT")) return "recovery_too_recent";
  if (message.includes("EVENT_NOT_HASHLESS_SUBMITTING")) return "event_state_changed";
  if (message.includes("LOCK_REQUIRED_FOR_ATTACH")) return "lock_required_for_attach";
  if (message.includes("EVENT_NOT_FOUND")) return "event_not_found";
  return "database_error";
}

/**
 * Khôi phục một event submitting không có hash dựa trên trạng thái thật của contract.
 * - Contract chưa ghi eventId: đưa về pending. Gửi lại an toàn vì contract từ chối eventId trùng.
 * - Contract đã ghi eventId: cần `transactionHash` (lấy từ PolygonScan); hash được đối chiếu receipt
 *   trước khi gắn, rồi đối soát thông thường chuyển event sang confirmed.
 */
export async function recoverHashlessSubmittingEvent(
  eventId: string,
  options: { transactionHash?: string } = {},
): Promise<RecoveryOutcome> {
  const supabase = getSupabaseServiceClient();
  const { data, error } = await supabase.from("blockchain_events")
    .select(`${EVENT_SELECT}, tx_status, transaction_hash`)
    .eq("id", eventId)
    .maybeSingle();
  if (error) return { eventId, outcome: "error", reason: "database_error" };
  if (!data) return { eventId, outcome: "skipped", reason: "event_not_found" };
  const row = data as unknown as EventRow & { tx_status: string; transaction_hash: string | null };
  if (row.tx_status !== BlockchainTransactionStatus.SUBMITTING || row.transaction_hash !== null) {
    return { eventId, outcome: "skipped", reason: "event_state_changed" };
  }

  let recorded: boolean;
  try {
    recorded = await getBlockchainReadOnlyContract().isEventRecorded(onChainEventIdFromDatabaseUuid(eventId));
  } catch (chainError) {
    console.error("Reading contract isEventRecorded failed", { eventId, chainError });
    return { eventId, outcome: "error", reason: "chain_unavailable" };
  }

  if (!recorded) {
    const { error: rpcError } = await supabase.rpc("recover_hashless_submitting_event", {
      p_event_id: eventId,
      p_action: "requeue",
    });
    if (rpcError) {
      const reason = mapRpcError(rpcError.message);
      if (reason === "database_error") console.error("Requeue of hashless submitting event failed", { eventId, rpcError });
      return { eventId, outcome: reason === "database_error" ? "error" : "skipped", reason };
    }
    return { eventId, outcome: "requeued" };
  }

  const transactionHash = options.transactionHash?.trim();
  if (!transactionHash) return { eventId, outcome: "needs_transaction_hash", reason: "contract_already_recorded" };
  if (!TX_HASH_PATTERN.test(transactionHash)) return { eventId, outcome: "error", reason: "invalid_transaction_hash" };

  const contractAddress = process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS;
  const trackingCode = trackingCodeOf(row);
  if (!contractAddress || !isAddress(contractAddress) || !trackingCode || !row.performed_by || !row.event_data_hash) {
    return { eventId, outcome: "error", reason: "missing_verification_data" };
  }

  try {
    const receipt = await getBlockchainReadOnlyProvider().getTransactionReceipt(transactionHash);
    const verification = verifyDeliveryEventReceipt(receipt, {
      dbEventId: eventId,
      transactionHash,
      trackingCode,
      eventType: row.event_type,
      performedByAddress: actorAddressForUser(row.performed_by),
      eventDataHash: row.event_data_hash,
      contractAddress,
    });
    if (verification.status !== "verified") {
      return { eventId, outcome: "error", reason: `receipt_${verification.status}` };
    }
  } catch (verifyError) {
    console.error("Verifying operator-provided transaction hash failed", { eventId, verifyError });
    return { eventId, outcome: "error", reason: "receipt_unavailable" };
  }

  const { error: attachError } = await supabase.rpc("recover_hashless_submitting_event", {
    p_event_id: eventId,
    p_action: "attach_hash",
    p_transaction_hash: transactionHash,
  });
  if (attachError) {
    const reason = mapRpcError(attachError.message);
    if (reason === "database_error") console.error("Attaching verified hash failed", { eventId, attachError });
    return { eventId, outcome: reason === "database_error" ? "error" : "skipped", reason };
  }
  return { eventId, outcome: "hash_attached" };
}

/**
 * Worker tự khôi phục trường hợp an toàn nhất: contract chưa ghi event nên đưa về pending.
 * Trường hợp contract đã ghi nhưng thiếu hash cần admin nhập hash, không tự xử lý.
 */
export async function autoRecoverHashlessSubmittingEvents(): Promise<RecoveryOutcome[]> {
  const stuck = await listHashlessSubmittingEvents(MAX_AUTO_RECOVERIES_PER_RUN);
  const outcomes: RecoveryOutcome[] = [];
  for (const event of stuck) {
    outcomes.push(await recoverHashlessSubmittingEvent(event.id));
  }
  return outcomes;
}
