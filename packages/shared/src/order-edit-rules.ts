// Quy tắc được sửa hoặc hủy đơn theo trạng thái.

import { OrderStatusCode } from "./enums";

/**
 * Quy tắc sửa/hủy đơn (YeuCau.docx 3.1.3.3 và 3.1.3.6), viết tay như state
 * machine khác của dự án. Database kiểm tra lại cùng điều kiện trong RPC
 * `cancel_order` và `update_order_details`; file này phục vụ UI và API trả lỗi sớm.
 */
export const OrderEditLevel = {
  /** Sửa được hàng hóa, COD, dịch vụ, phí, ghi chú, SĐT người nhận. */
  FULL: "full",
  /** Chỉ sửa ghi chú giao hàng và SĐT người nhận. */
  LIMITED: "limited",
  NONE: "none",
} as const;
export type OrderEditLevel = (typeof OrderEditLevel)[keyof typeof OrderEditLevel];

/** Các trạng thái còn được hủy đơn. */
export const CANCELLABLE_ORDER_STATUSES: readonly string[] = [
  OrderStatusCode.CREATED,
  OrderStatusCode.PENDING_ASSIGNMENT,
  // Đã phân công nhưng shipper chưa lấy hàng.
  OrderStatusCode.ASSIGNED,
];

/** Mức được sửa đơn theo trạng thái. */
export function orderEditLevel(statusCode: string | null | undefined): OrderEditLevel {
  if (statusCode === OrderStatusCode.CREATED || statusCode === OrderStatusCode.PENDING_ASSIGNMENT) {
    return OrderEditLevel.FULL;
  }
  if (statusCode === OrderStatusCode.ASSIGNED) return OrderEditLevel.LIMITED;
  return OrderEditLevel.NONE;
}

/** Trạng thái này có được hủy đơn không. */
export function canCancelOrderStatus(statusCode: string | null | undefined): boolean {
  return statusCode != null && CANCELLABLE_ORDER_STATUSES.includes(statusCode);
}

/** Đơn đã thu phí hoặc người trả đã báo chuyển khoản thì hủy phải kèm ghi chú hoàn phí. */
export function cancelNeedsRefundNote(order: {
  shipping_payment_status?: string | null;
  shipping_transferred_at?: string | null;
}): boolean {
  return order.shipping_payment_status === "paid" || Boolean(order.shipping_transferred_at);
}

/** Thông báo không được sửa đơn. */
export function orderNotEditableMessage(statusCode: string | null | undefined): string {
  return `Đơn ở trạng thái "${statusCode ?? "không xác định"}" đã vào quá trình vận chuyển nên không thể chỉnh sửa.`;
}

/** Thông báo không được hủy đơn. */
export function orderNotCancellableMessage(statusCode: string | null | undefined): string {
  if (statusCode === OrderStatusCode.CANCELLED) return "Đơn đã được hủy trước đó.";
  if (statusCode === OrderStatusCode.DELIVERED || statusCode === OrderStatusCode.RETURNED) {
    return "Đơn đã giao hoặc đã hoàn hàng nên không thể hủy.";
  }
  return "Shipper đã lấy hàng nên không thể hủy đơn. Đơn đang vận chuyển cần xử lý bằng ngoại lệ vận chuyển hoặc hoàn hàng.";
}
