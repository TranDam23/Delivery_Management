// Tính bù mã băm cho các sự kiện cũ đã có payload nhưng chưa có hash.

import { BlockchainTransactionStatus } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { materializeDeliveryEventOutbox } from "@/lib/blockchain/queue-event";
import { eventLabel } from "@/lib/blockchain/integrity-analysis";

/**
 * Event giao nhận tạo ra khi việc ghi Blockchain đang tắt có bản ghi Outbox kèm payload bất biến nhưng CHƯA có
 * event_data_hash (hash chỉ được tính ở bước materialize, mà bước đó bị bỏ qua lúc chain tắt). Thiếu hash thì
 * worker từ chối với lý do "thiếu event_data_hash hợp lệ". Hàm ở đây gọi lại đúng bước materialize có sẵn của hệ thống.
 */

const LIMIT = 100;

/** Một sự kiện đang thiếu hash. */
export interface MissingHashItem {
  eventId: string;
  deliveryEventId: string;
  trackingCode: string | null;
  eventType: string;
  eventLabel: string;
  createdAt: string;
}

/** Danh sách sự kiện thiếu hash. */
export interface MissingHashPreview {
  total: number;
  items: MissingHashItem[];
}

/** Kết quả sau khi tính bù. */
export interface MissingHashApplyResult extends MissingHashPreview {
  materialized: number;
  failed: number;
  results: Array<{ eventId: string; outcome: "materialized" | "skipped" | "failed" }>;
}

/** Liệt kê sự kiện thiếu hash, chỉ đọc. */
export async function previewMissingHashes(): Promise<MissingHashPreview> {
  const { data, error, count } = await getSupabaseServiceClient().from("blockchain_events")
    .select("id, delivery_event_id, event_type, created_at, orders(tracking_code)", { count: "exact" })
    .eq("tx_status", BlockchainTransactionStatus.PENDING)
    .is("transaction_hash", null)
    .is("event_data_hash", null)
    .not("delivery_event_id", "is", null)
    .not("event_payload", "is", null)
    .order("created_at", { ascending: true })
    .limit(LIMIT);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as unknown as Array<{ id: string; delivery_event_id: string | null; event_type: string; created_at: string; orders: { tracking_code: string } | { tracking_code: string }[] | null }>;
  const items = rows
    .filter((row): row is typeof row & { delivery_event_id: string } => row.delivery_event_id !== null)
    .map((row): MissingHashItem => {
      const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
      return {
        eventId: row.id,
        deliveryEventId: row.delivery_event_id,
        trackingCode: order?.tracking_code ?? null,
        eventType: row.event_type,
        eventLabel: eventLabel(row.event_type),
        createdAt: row.created_at,
      };
    });
  return { total: count ?? items.length, items };
}

/** Tính hash cho từng event từ payload đã lưu (không đổi payload). Danh sách luôn lấy lại ở server. */
export async function applyMissingHashes(): Promise<MissingHashApplyResult> {
  const preview = await previewMissingHashes();
  const results: MissingHashApplyResult["results"] = [];
  let materialized = 0;
  let failed = 0;
  for (const item of preview.items) {
    try {
      const done = await materializeDeliveryEventOutbox(item.deliveryEventId);
      if (done) materialized += 1;
      results.push({ eventId: item.eventId, outcome: done ? "materialized" : "skipped" });
    } catch (error) {
      failed += 1;
      results.push({ eventId: item.eventId, outcome: "failed" });
      console.error("Materializing missing Blockchain hash failed", { eventId: item.eventId, message: error instanceof Error ? error.message : "unknown" });
    }
  }
  return { ...preview, materialized, failed, results };
}
