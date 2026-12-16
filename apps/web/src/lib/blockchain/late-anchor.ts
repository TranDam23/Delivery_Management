// Cho phép ghi muộn một mốc cũ sau khi đơn đã có mốc mới hơn trên chain.

import { BlockchainTransactionStatus } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { validatePendingBlockchainEvent } from "@/lib/blockchain/dispatch-pending";
import { eventLabel } from "@/lib/blockchain/integrity-analysis";

/** Lý do chặn mà việc ghi muộn gỡ được: mốc cũ hơn một mốc đã lên chain. */
export const LATE_BLOCK_PATTERN = /cũ hơn event đã confirmed/i;

/** Số sự kiện tối đa được xét mỗi lần. */
const SCAN_LIMIT = 60;

/** Một sự kiện đủ điều kiện ghi muộn. */
export interface LateAnchorItem {
  eventId: string;
  trackingCode: string | null;
  eventType: string;
  eventLabel: string;
  createdAt: string;
}

/** Kết quả xem trước. */
export interface LateAnchorPreview {
  /** Số event đang chờ đã xét. */
  scanned: number;
  items: LateAnchorItem[];
}

/** Kiểm tra lý do bị chặn có phải do thứ tự thời gian. */
export function isLateBlockReason(message: string | null | undefined): boolean {
  return typeof message === "string" && LATE_BLOCK_PATTERN.test(message);
}

/** Lấy lý do sự kiện bị chặn; null nếu gửi được. */
async function blockedMessage(eventId: string): Promise<string | null> {
  const response = await validatePendingBlockchainEvent(eventId);
  if (response.ok) return null;
  try {
    const payload = await response.clone().json() as { error?: unknown };
    return typeof payload.error === "string" ? payload.error : null;
  } catch {
    return null;
  }
}

/** Chạy công việc trên danh sách với số lượng song song giới hạn. */
async function mapWithConcurrency<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  /** Một luồng xử lý, lấy lần lượt phần tử tiếp theo. */
  async function runner(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return results;
}

/** Các event đang chờ bị chặn đúng vì quy tắc thứ tự "cũ hơn event đã confirmed". Chỉ đọc. */
export async function previewLateAnchor(trackingCodes: string[] | null): Promise<LateAnchorPreview> {
  const db = getSupabaseServiceClient();
  let query = db.from("blockchain_events")
    .select("id, event_type, created_at, orders!inner(tracking_code)")
    .eq("tx_status", BlockchainTransactionStatus.PENDING)
    .is("transaction_hash", null)
    .eq("late_anchor", false)
    .order("created_at", { ascending: true })
    .limit(SCAN_LIMIT);
  if (trackingCodes && trackingCodes.length > 0) query = query.in("orders.tracking_code", trackingCodes);
  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as unknown as Array<{ id: string; event_type: string; created_at: string; orders: { tracking_code: string } | { tracking_code: string }[] | null }>;
  const checked = await mapWithConcurrency(rows, 4, async (row) => ({ row, message: await blockedMessage(row.id) }));
  const items = checked
    .filter(({ message }) => isLateBlockReason(message))
    .map(({ row }): LateAnchorItem => {
      const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
      return { eventId: row.id, trackingCode: order?.tracking_code ?? null, eventType: row.event_type, eventLabel: eventLabel(row.event_type), createdAt: row.created_at };
    });
  return { scanned: rows.length, items };
}

/**
 * Đánh dấu ghi muộn cho các event bị chặn vì quy tắc thứ tự. Danh sách luôn tính lại ở server.
 * Chỉ đổi cờ late_anchor của event còn đang chờ gửi; không đụng tới payload hay hash.
 */
export async function applyLateAnchor(trackingCodes: string[] | null): Promise<LateAnchorPreview & { updated: number }> {
  const preview = await previewLateAnchor(trackingCodes);
  if (preview.items.length === 0) return { ...preview, updated: 0 };
  const db = getSupabaseServiceClient();
  const { data, error } = await db.from("blockchain_events")
    .update({ late_anchor: true })
    .in("id", preview.items.map((item) => item.eventId))
    .eq("tx_status", BlockchainTransactionStatus.PENDING)
    .is("transaction_hash", null)
    .select("id");
  if (error) throw new Error(error.message);
  return { ...preview, updated: data?.length ?? 0 };
}
