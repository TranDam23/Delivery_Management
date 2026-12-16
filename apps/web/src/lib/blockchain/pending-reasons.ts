// Giải thích vì sao từng sự kiện đang chờ chưa được gửi và gợi ý xử lý.

import { BlockchainTransactionStatus } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { validatePendingBlockchainEvent } from "@/lib/blockchain/dispatch-pending";
import { eventLabel } from "@/lib/blockchain/integrity-analysis";

/** Lý do và gợi ý của một sự kiện đang chờ. */
export interface PendingReason {
  eventId: string;
  trackingCode: string | null;
  eventType: string;
  eventLabel: string;
  createdAt: string;
  /** true nếu worker sẽ gửi event này ở lượt kế tiếp. */
  eligible: boolean;
  httpStatus: number;
  /** Thông báo của bộ kiểm tra điều kiện gửi khi bị chặn. */
  reason: string | null;
  /** Gợi ý hướng xử lý cho người vận hành. */
  hint: string | null;
}

/** Hướng xử lý gợi ý theo lý do mà bộ kiểm tra điều kiện gửi trả về. */
export function hintForReason(reason: string | null): string | null {
  if (!reason) return null;
  const rules: Array<[RegExp, string]> = [
    [/trước đó của order chưa confirmed/i, "Đơn còn một mốc đứng trước chưa lên chain. Có thể là mốc nhập/xuất kho cũ không có bản ghi Outbox hoặc event trước đang chờ. Dùng mục Đối chiếu quy trình đơn hàng để xem mốc nào đang thiếu."],
    [/cũ hơn event đã confirmed/i, "Một mốc muộn hơn của đơn đã lên chain trước. Blockchain bất biến nên không chèn mốc cũ hơn vào giữa được; cân nhắc đánh dấu không neo mốc này."],
    [/event_data_hash/i, "Event cũ chưa có hash (tạo khi ghi Blockchain đang tắt). Dùng khối Hoàn thiện hash cho event cũ để tính hash từ payload đã lưu."],
    [/chain_event_type/i, "Một sự kiện giao nhận của đơn thiếu loại sự kiện Blockchain. Cần bổ sung dữ liệu cho sự kiện đó."],
    [/ORDER_CREATED/i, "Đơn bắt buộc có mốc tạo đơn nhưng chưa có bản ghi Outbox tương ứng."],
    [/event_time bị trùng/i, "Hai mốc có cùng thời điểm chính xác nên không xác định được thứ tự."],
    [/warehouse event/i, "Sự kiện kho không liên kết đúng với bản ghi nhập/xuất kho hoặc chặng vận chuyển."],
    [/delivery event/i, "Sự kiện Outbox không liên kết đúng với sự kiện giao nhận nguồn."],
    [/payload|hash/i, "Dữ liệu của event không hợp lệ hoặc không khớp hash. Xem báo cáo toàn vẹn dữ liệu."],
    [/RECEIVER_CONFIRMED|DELIVERED trước đó/i, "Xác nhận nhận hàng cần sự kiện giao thành công đã confirmed trước."],
  ];
  for (const [pattern, hint] of rules) if (pattern.test(reason)) return hint;
  return null;
}

/** Đọc kết quả của bộ kiểm tra điều kiện gửi (chỉ kiểm tra, không gửi gì). */
export async function parseValidation(response: Response): Promise<{ eligible: boolean; httpStatus: number; reason: string | null }> {
  let payload: unknown = null;
  try {
    payload = await response.clone().json();
  } catch {
    payload = null;
  }
  const record = typeof payload === "object" && payload !== null ? payload as { success?: boolean; error?: string; data?: { status?: string } } : {};
  const eligible = response.ok && record.success === true && record.data?.status === "eligible";
  return { eligible, httpStatus: response.status, reason: eligible ? null : (typeof record.error === "string" ? record.error : `Mã phản hồi ${response.status}`) };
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

/** Giải thích vì sao từng event đang chờ chưa được gửi. Chỉ chạy bước kiểm tra điều kiện, không gửi giao dịch. */
export async function explainPendingEvents(limit = 30): Promise<{ total: number; items: PendingReason[] }> {
  const supabase = getSupabaseServiceClient();
  const { data, count, error } = await supabase.from("blockchain_events")
    .select("id, event_type, created_at, orders(tracking_code)", { count: "exact" })
    .eq("tx_status", BlockchainTransactionStatus.PENDING)
    .is("transaction_hash", null)
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as unknown as Array<{ id: string; event_type: string; created_at: string; orders: { tracking_code: string } | { tracking_code: string }[] | null }>;
  const items = await mapWithConcurrency(rows, 4, async (row): Promise<PendingReason> => {
    const result = await parseValidation(await validatePendingBlockchainEvent(row.id));
    const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    return {
      eventId: row.id,
      trackingCode: order?.tracking_code ?? null,
      eventType: row.event_type,
      eventLabel: eventLabel(row.event_type),
      createdAt: row.created_at,
      eligible: result.eligible,
      httpStatus: result.httpStatus,
      reason: result.reason,
      hint: hintForReason(result.reason),
    };
  });
  return { total: count ?? items.length, items };
}
