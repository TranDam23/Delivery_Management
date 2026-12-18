// Kiểu dữ liệu và hàm hiển thị đơn hàng trên giao diện.

import { requiresPrepayment } from "@/lib/shipping-payment";
import { OrderStatusCode } from "@delivery/shared";
import type { OrderProgress } from "@/lib/order-progress-types";

/** Trạng thái đơn. */
export interface OrderStatusSummary {
  code: string;
  name: string;
  is_final?: boolean;
}

/** Thông tin liên hệ. */
export interface OrderContactSummary {
  id: string;
  name: string;
  phone: string;
}

/** Thông tin địa chỉ. */
export interface OrderAddressSummary {
  id: string;
  recipient_name: string;
  phone: string;
  address_line: string;
  ward: string | null;
  district: string | null;
  province: string | null;
}

/** Thông tin kho. */
export interface OrderWarehouseSummary {
  id: string;
  code: string;
  name: string;
  ward: string | null;
  district: string | null;
  province: string;
  warehouse_level: string;
}

/** Đơn trong danh sách. */
export interface OrderListItem {
  id: string;
  shipping_fee_payer?: "sender" | "receiver" | null;
  shipping_payment_method?: "cash" | "vietqr" | "momo" | null;
  shipping_payment_status?: "pending" | "paid";
  tracking_code: string;
  qr_code: string;
  sender_id: string;
  receiver_id: string;
  service_type: string;
  cod_amount: number;
  total_fee: number;
  note: string | null;
  created_at: string;
  order_statuses: OrderStatusSummary | OrderStatusSummary[] | null;
  sender: OrderContactSummary | OrderContactSummary[] | null;
  receiver: OrderContactSummary | OrderContactSummary[] | null;
  pickup_address: OrderAddressSummary | OrderAddressSummary[] | null;
  delivery_address: OrderAddressSummary | OrderAddressSummary[] | null;
  pickup_warehouse?: OrderWarehouseSummary | OrderWarehouseSummary[] | null;
  delivery_warehouse?: OrderWarehouseSummary | OrderWarehouseSummary[] | null;
}

/** Chi tiết đơn. */
export interface OrderDetail extends OrderListItem {
  shipping_fee_payer: "sender" | "receiver" | null;
  shipping_payment_method: "cash" | "vietqr" | "momo" | null;
  shipping_payment_status: "pending" | "paid";
  shipping_payee_kind?: "bank" | "momo" | null;
  shipping_payee_bank_bin?: string | null;
  shipping_payee_bank_name?: string | null;
  shipping_payee_account_number?: string | null;
  shipping_payee_account_name?: string | null;
  shipping_payee_qr_url?: string | null;
  shipping_transferred_at?: string | null;
  shipping_paid_at?: string | null;
  return_fee?: number | string | null;
  outbound_fee_paid_at?: string | null;
  cancel_reason: string | null;
  cancelled_at?: string | null;
  refund_note?: string | null;
  updated_at: string;
  order_items: Array<{
    id: string;
    item_name: string;
    item_type: string | null;
    quantity: number;
    weight: number | null;
    length: number | null;
    width: number | null;
    height: number | null;
    declared_value: number | null;
    note: string | null;
  }>;
}

/** Một mốc giao hàng. */
export interface OrderEvent {
  id?: string;
  event_time: string;
  location_lat?: number | null;
  location_lng?: number | null;
  note?: string | null;
  image_url?: string | null;
  order_statuses: OrderStatusSummary | OrderStatusSummary[] | null;
}

/** Thông tin đơn trên trang tra cứu. */
export interface TrackingOrder {
  tracking_code: string;
  service_type: string;
  created_at: string;
  expected_delivery_date: string | null;
  estimate_source: "scheduled" | "service";
  order_statuses: OrderStatusSummary | OrderStatusSummary[] | null;
}

/** Một mốc trên dòng thời gian tra cứu. */
export interface TrackingTimelineEntry {
  kind: "created" | "status" | "warehouse";
  time: string;
  label: string;
  location: string | null;
  actor: string;
}

/** Kết quả tra cứu đơn. */
export interface TrackingResult {
  order: TrackingOrder;
  timeline: TrackingTimelineEntry[];
  progress?: OrderProgress | null;
  blockchainEvents: Array<{
    event_type: string;
    transaction_hash: string | null;
    block_number: number | null;
    tx_status: string;
    created_at: string;
  }>;
}

/** Lấy bản ghi quan hệ, dù Supabase trả về mảng hay object. */
export function relationValue<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

/** Tên tiếng Việt của trạng thái đơn. */
export const STATUS_LABEL: Record<string, string> = {
  [OrderStatusCode.CREATED]: "Đã tạo đơn",
  [OrderStatusCode.PENDING_ASSIGNMENT]: "Chờ phân công",
  [OrderStatusCode.ASSIGNED]: "Đã phân công",
  [OrderStatusCode.PICKED_UP]: "Đã lấy hàng",
  [OrderStatusCode.IN_WAREHOUSE]: "Tại kho",
  [OrderStatusCode.IN_TRANSIT]: "Đang vận chuyển",
  [OrderStatusCode.DELIVERING]: "Đang giao hàng",
  [OrderStatusCode.DELIVERED]: "Giao thành công",
  [OrderStatusCode.DELIVERY_FAILED]: "Giao thất bại",
  [OrderStatusCode.REDELIVERY]: "Giao lại",
  [OrderStatusCode.RETURNING]: "Đang hoàn hàng",
  [OrderStatusCode.RETURNED]: "Đã hoàn hàng",
  [OrderStatusCode.CANCELLED]: "Đã hủy",
};

/** Lấy mã trạng thái. */
export function statusCode(value: OrderStatusSummary | OrderStatusSummary[] | null): string {
  return relationValue(value)?.code ?? "";
}

/** Lấy tên trạng thái để hiển thị. */
export function statusLabel(value: OrderStatusSummary | OrderStatusSummary[] | null): string {
  const status = relationValue(value);
  return STATUS_LABEL[status?.code ?? ""] ?? status?.name ?? "Chưa cập nhật";
}

/** Chọn màu nhãn theo trạng thái. */
export function statusClass(value: OrderStatusSummary | OrderStatusSummary[] | null): string {
  switch (statusCode(value)) {
    case OrderStatusCode.DELIVERED:
      return "bg-dt-green/10 text-dt-green";
    case OrderStatusCode.CANCELLED:
    case OrderStatusCode.DELIVERY_FAILED:
      return "bg-dt-red/10 text-red-300";
    case OrderStatusCode.CREATED:
    case OrderStatusCode.ASSIGNED:
      return "bg-dt-yellow/10 text-dt-yellow";
    default:
      return "bg-sky-400/10 text-sky-300";
  }
}

/** Định dạng tiền Việt Nam. */
export function formatVnd(value: number): string {
  return new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(value);
}

/** Định dạng ngày giờ kiểu Việt Nam. */
export function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Ghép địa chỉ thành một chuỗi. */
export function addressText(address: OrderAddressSummary | null): string {
  if (!address) return "Chưa có địa chỉ";
  return [address.address_line, address.ward, address.district, address.province]
    .filter(Boolean)
    .join(", ");
}

/** Đơn trả trước chưa được xác nhận tiền (đơn đã hủy/kết thúc thì không gắn nhãn). */
export function isAwaitingPaymentLabel(order: Pick<OrderListItem, "shipping_fee_payer" | "shipping_payment_method" | "shipping_payment_status" | "order_statuses">): boolean {
  const status = Array.isArray(order.order_statuses) ? order.order_statuses[0] : order.order_statuses;
  return order.shipping_payment_status === "pending"
    && requiresPrepayment(order.shipping_fee_payer, order.shipping_payment_method)
    && ["CREATED", "PENDING_ASSIGNMENT"].includes(status?.code ?? "");
}
