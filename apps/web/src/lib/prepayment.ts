// Đơn trả trước: người gửi trả phí bằng VietQR/MoMo phải được xác nhận đã trả thì mới xử lý tiếp.

import { looseDb } from "@/lib/correction-service";
import { requiresPrepayment } from "@/lib/shipping-payment";

/** Thông báo khi thao tác trên đơn chưa được xác nhận tiền. */
export const ORDER_UNPAID_MESSAGE = "Đơn đang chờ xác nhận thanh toán phí vận chuyển. Admin hoặc điều phối viên xác nhận đã nhận tiền rồi mới phân công, lấy hàng hay giao được.";

/** Đơn còn chờ xác nhận tiền và hàng chưa được lấy (cùng quy tắc với hàm is_order_awaiting_payment trong CSDL). */
export async function isOrderAwaitingPayment(orderId: string): Promise<boolean> {
  const db = looseDb();
  const { data: order, error } = await db.from("orders")
    .select("shipping_fee_payer, shipping_payment_method, shipping_payment_status").eq("id", orderId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!order || order.shipping_payment_status !== "pending"
    || !requiresPrepayment(order.shipping_fee_payer, order.shipping_payment_method)) return false;
  const { data: started, error: legError } = await db.from("shipment_legs").select("id")
    .eq("order_id", orderId).in("status", ["IN_PROGRESS", "COMPLETED"]).limit(1);
  if (legError) throw new Error(legError.message);
  return (started ?? []).length === 0;
}
