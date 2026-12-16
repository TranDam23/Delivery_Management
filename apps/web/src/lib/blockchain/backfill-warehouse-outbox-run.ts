// Xem trước và thực hiện việc bổ sung sự kiện kho vào hàng đợi blockchain.

import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { loadOrderBundles, ORDER_COLUMNS, type OrderRowForBundle } from "@/lib/blockchain/integrity-data";
import { queueBlockchainEvent } from "@/lib/blockchain/queue-event";
import { buildBackfillCandidates, type BackfillCandidate } from "@/lib/blockchain/backfill-warehouse-outbox";
import type { BlockchainEventType } from "@delivery/shared";

/** Số đơn quét mỗi lần và số event tối đa bổ sung mỗi lần bấm. */
export const BACKFILL_ORDER_LIMIT = 150;
/** Số sự kiện tối đa được bổ sung mỗi lần bấm. */
export const BACKFILL_APPLY_LIMIT = 100;

/** Kế hoạch bổ sung (xem trước). */
export interface BackfillPlan {
  ordersScanned: number;
  candidates: Array<Omit<BackfillCandidate, "payload">>;
  /** Bổ sung được ngay theo đúng thứ tự. */
  addable: number;
  /** Chỉ bổ sung được nếu admin cho phép ghi muộn (đơn đã có mốc muộn hơn lên chain). */
  lateAddable: number;
  blocked: number;
}

/** Kết quả sau khi bổ sung. */
export interface BackfillApplyResult extends BackfillPlan {
  created: number;
  skipped: number;
  failed: number;
  disabled: boolean;
  items: Array<{ warehouseEventId: string; trackingCode: string; outcome: "created" | "skipped" | "failed" | "disabled"; reason: string | null }>;
}

/** Quét các đơn và gom danh sách sự kiện kho còn thiếu. */
async function plan(trackingCodes: string[] | null): Promise<{ ordersScanned: number; candidates: BackfillCandidate[] }> {
  const db = getSupabaseServiceClient();
  // Chỉ xét đơn đã có ít nhất một sự kiện Blockchain: đơn chưa từng được neo thì không bổ sung từng phần.
  let query = db.from("orders").select(`${ORDER_COLUMNS}, blockchain_events!inner(id)`)
    .order("created_at", { ascending: true })
    .limit(BACKFILL_ORDER_LIMIT);
  if (trackingCodes && trackingCodes.length > 0) query = query.in("tracking_code", trackingCodes);
  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const orders = (data ?? []) as unknown as OrderRowForBundle[];
  const bundles = await loadOrderBundles(db, orders);
  const candidates: BackfillCandidate[] = [];
  for (const order of orders) {
    const bundle = bundles.get(order.id);
    if (bundle) candidates.push(...buildBackfillCandidates(bundle));
  }
  return { ordersScanned: orders.length, candidates };
}

/** Đếm số mục thêm được, cần ghi muộn và bị chặn. */
function summarize(ordersScanned: number, candidates: BackfillCandidate[]): BackfillPlan {
  return {
    ordersScanned,
    candidates: candidates.map((candidate) => ({
      warehouseEventId: candidate.warehouseEventId,
      orderId: candidate.orderId,
      trackingCode: candidate.trackingCode,
      chainEventType: candidate.chainEventType,
      warehouseEventType: candidate.warehouseEventType,
      warehouseName: candidate.warehouseName,
      eventTime: candidate.eventTime,
      performedBy: candidate.performedBy,
      blockedReason: candidate.blockedReason,
      needsLateAnchor: candidate.needsLateAnchor,
    })),
    addable: candidates.filter((candidate) => candidate.blockedReason === null && !candidate.needsLateAnchor).length,
    lateAddable: candidates.filter((candidate) => candidate.blockedReason === null && candidate.needsLateAnchor).length,
    blocked: candidates.filter((candidate) => candidate.blockedReason !== null).length,
  };
}

/** Xem trước: liệt kê các sự kiện kho chưa có Outbox và cái nào bổ sung được. Chỉ đọc. */
export async function previewWarehouseOutboxBackfill(trackingCodes: string[] | null): Promise<BackfillPlan> {
  const { ordersScanned, candidates } = await plan(trackingCodes);
  return summarize(ordersScanned, candidates);
}

/**
 * Bổ sung Outbox ở trạng thái pending cho các sự kiện kho đủ điều kiện, theo thứ tự thời gian của từng đơn.
 * Chỉ thêm bản ghi mới, không sửa hay xóa dữ liệu cũ. Worker sẽ gửi các event này như bình thường.
 * Danh sách ứng viên luôn được tính lại ở server, không nhận từ trình duyệt.
 */
export async function applyWarehouseOutboxBackfill(trackingCodes: string[] | null, allowLate = false): Promise<BackfillApplyResult> {
  const { ordersScanned, candidates } = await plan(trackingCodes);
  const base = summarize(ordersScanned, candidates);
  const db = getSupabaseServiceClient();
  const items: BackfillApplyResult["items"] = [];
  let created = 0;
  let skipped = 0;
  let failed = 0;
  let disabled = false;

  let attempts = 0;
  for (const candidate of candidates) {
    if (candidate.blockedReason !== null) {
      skipped += 1;
      items.push({ warehouseEventId: candidate.warehouseEventId, trackingCode: candidate.trackingCode, outcome: "skipped", reason: candidate.blockedReason });
      continue;
    }
    if (candidate.needsLateAnchor && !allowLate) {
      skipped += 1;
      items.push({ warehouseEventId: candidate.warehouseEventId, trackingCode: candidate.trackingCode, outcome: "skipped", reason: "Đơn đã có mốc muộn hơn lên blockchain; cần cho phép ghi muộn." });
      continue;
    }
    if (attempts >= BACKFILL_APPLY_LIMIT) break;
    attempts += 1;

    // Kiểm tra lại ngay trước khi ghi để hai lần bấm gần nhau không tạo bản ghi trùng.
    const { data: existing, error: existingError } = await db.from("blockchain_events")
      .select("id, event_payload").eq("order_id", candidate.orderId).in("event_type", ["IN_WAREHOUSE", "IN_TRANSIT"]);
    if (existingError) {
      failed += 1;
      items.push({ warehouseEventId: candidate.warehouseEventId, trackingCode: candidate.trackingCode, outcome: "failed", reason: "Không kiểm tra được Outbox hiện có." });
      continue;
    }
    const already = (existing ?? []).some((row) => {
      const payload = row.event_payload as { warehouseEventId?: unknown } | null;
      return typeof payload?.warehouseEventId === "string" && payload.warehouseEventId.toLowerCase() === candidate.warehouseEventId.toLowerCase();
    });
    if (already) {
      skipped += 1;
      items.push({ warehouseEventId: candidate.warehouseEventId, trackingCode: candidate.trackingCode, outcome: "skipped", reason: "Đã có bản ghi Outbox." });
      continue;
    }

    const result = await queueBlockchainEvent({
      orderId: candidate.orderId,
      trackingCode: candidate.trackingCode,
      eventType: candidate.chainEventType as BlockchainEventType,
      performedBy: candidate.performedBy!,
      payload: candidate.payload,
    });
    if (result.status === "queued") {
      if (candidate.needsLateAnchor) {
        const { error: lateError } = await db.from("blockchain_events").update({ late_anchor: true }).eq("id", result.eventId).eq("tx_status", "pending");
        if (lateError) {
          failed += 1;
          items.push({ warehouseEventId: candidate.warehouseEventId, trackingCode: candidate.trackingCode, outcome: "failed", reason: "Đã thêm Outbox nhưng không đánh dấu được ghi muộn; event sẽ không gửi được cho tới khi đánh dấu." });
          continue;
        }
      }
      created += 1;
      items.push({ warehouseEventId: candidate.warehouseEventId, trackingCode: candidate.trackingCode, outcome: "created", reason: null });
    } else if (result.status === "disabled") {
      disabled = true;
      items.push({ warehouseEventId: candidate.warehouseEventId, trackingCode: candidate.trackingCode, outcome: "disabled", reason: "Ghi Blockchain đang tắt (BLOCKCHAIN_WRITE_ENABLED)." });
      break;
    } else {
      failed += 1;
      items.push({ warehouseEventId: candidate.warehouseEventId, trackingCode: candidate.trackingCode, outcome: "failed", reason: result.error });
    }
  }

  return { ...base, created, skipped, failed, disabled, items };
}
