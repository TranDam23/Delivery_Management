import { looseDb } from "@/lib/correction-service";

export const ORDER_LOCKED_MESSAGE = "Đơn đang bị khóa do quá hạn giao. Không thể phân công, xuất giao hay xác nhận giao. Liên hệ Admin để mở khóa kèm hạn giao mới.";

export interface OrderLockInfo {
  /** warned: đã quá hạn và đang chờ khóa; locked: đã khóa. */
  state: "warned" | "locked";
  dueAt: string;
  lockDueAt: string | null;
  lockedAt: string | null;
}

/** Hồ sơ quá hạn đang mở của đơn (null nếu không có hoặc chưa chạy migration). */
export async function getOrderLockInfo(orderId: string): Promise<OrderLockInfo | null> {
  const { data, error } = await looseDb().from("order_overdue_cases")
    .select("due_at, lock_due_at, locked_at").eq("order_id", orderId).is("unlocked_at", null).is("closed_at", null).maybeSingle();
  if (error || !data) {
    if (error) console.error("Reading order lock failed", error.message);
    return null;
  }
  return { state: data.locked_at ? "locked" : "warned", dueAt: data.due_at, lockDueAt: data.lock_due_at, lockedAt: data.locked_at };
}

export async function isOrderLocked(orderId: string): Promise<boolean> {
  return (await getOrderLockInfo(orderId))?.state === "locked";
}
