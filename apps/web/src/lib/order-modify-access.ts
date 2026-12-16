// Quyền sửa và hủy đơn hàng.

import { RoleCode, type AuthTokenPayload } from "@delivery/shared";
import type { getSupabaseServiceClient } from "@/lib/supabase/server";
import { checkOrderViewAccess } from "@/lib/order-access";
import { isOrderLocked } from "@/lib/order-lock";
import { relationValue } from "@/lib/order-ui";

/** Client Supabase dùng khóa service. */
type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

/** Tỉnh và phường của một địa chỉ. */
type AddressInfo = { province: string | null; ward: string | null };

/** Thông tin đơn cần để xét quyền sửa. */
export interface ModifiableOrder {
  id: string;
  trackingCode: string;
  statusCode: string | null;
  serviceType: string;
  shippingPaymentStatus: string | null;
  shippingTransferredAt: string | null;
  pickupAddress: AddressInfo | null;
  deliveryAddress: AddressInfo | null;
}

/** Kết quả xét quyền sửa đơn. */
export type OrderModifyAccess =
  | { allowed: true; order: ModifiableOrder }
  | { allowed: false; error: string; status: number };

/**
 * Ai được sửa/hủy đơn (bảng 3.3): khách là người gửi của đơn, điều phối viên
 * trong phạm vi kho/tỉnh phụ trách, và quản trị viên. Người nhận, shipper và
 * nhân viên kho không được sửa/hủy đơn.
 */
export async function checkOrderModifyAccess(
  supabase: ServiceClient,
  auth: AuthTokenPayload,
  orderId: string,
): Promise<OrderModifyAccess> {
  if (
    auth.roleCode !== RoleCode.CUSTOMER
    && auth.roleCode !== RoleCode.DISPATCHER
    && auth.roleCode !== RoleCode.ADMIN
  ) {
    return { allowed: false, error: "Forbidden", status: 403 };
  }

  const { data: order, error } = await supabase.from("orders")
    .select(`id, tracking_code, sender_user_id, service_type, shipping_payment_status, shipping_transferred_at,
      order_statuses(code),
      pickup_address:addresses!orders_pickup_address_id_fkey(province, ward),
      delivery_address:addresses!orders_delivery_address_id_fkey(province, ward)`)
    .eq("id", orderId)
    .maybeSingle();
  if (error) return { allowed: false, error: "Không thể kiểm tra đơn hàng.", status: 500 };
  if (!order) return { allowed: false, error: "Không tìm thấy đơn hàng.", status: 404 };

  if (auth.roleCode === RoleCode.CUSTOMER) {
    if (order.sender_user_id !== auth.userId) {
      return { allowed: false, error: "Chỉ người tạo đơn mới được sửa hoặc hủy đơn này.", status: 403 };
    }
    if (await isOrderLocked(orderId)) {
      return { allowed: false, error: "Đơn đang bị khóa do quá hạn giao nên chưa sửa hoặc hủy được. Vui lòng liên hệ tổng đài hoặc điều phối viên.", status: 409 };
    }
  } else if (auth.roleCode === RoleCode.DISPATCHER) {
    const access = await checkOrderViewAccess(supabase, auth, orderId);
    if (!access.allowed) return { allowed: false, error: access.error, status: access.status };
  }

  return {
    allowed: true,
    order: {
      id: order.id,
      trackingCode: order.tracking_code,
      statusCode: relationValue(order.order_statuses)?.code ?? null,
      serviceType: order.service_type,
      shippingPaymentStatus: order.shipping_payment_status,
      shippingTransferredAt: order.shipping_transferred_at,
      pickupAddress: relationValue(order.pickup_address),
      deliveryAddress: relationValue(order.delivery_address),
    },
  };
}

/** Đổi mã lỗi RPC (RAISE EXCEPTION) thành thông báo và HTTP status cho người dùng. */
export function mapOrderModifyError(message: string): { text: string; status: number } | null {
  const rules: Array<[string, string, number]> = [
    ["ORDER_NOT_FOUND", "Không tìm thấy đơn hàng.", 404],
    ["ORDER_NOT_EDITABLE", "Đơn đã vào quá trình vận chuyển nên không thể chỉnh sửa.", 409],
    ["ORDER_EDIT_FIELD_LOCKED", "Đơn đã phân công nên chỉ sửa được ghi chú và số điện thoại người nhận.", 409],
    ["SHIPPING_FEE_LOCKED", "Đơn đã thu phí hoặc đã báo chuyển khoản nên không thể thay đổi phí vận chuyển. Hãy hủy đơn và tạo lại nếu cần đổi hàng hóa hoặc dịch vụ.", 409],
    ["ORDER_NOT_CANCELLABLE", "Chỉ hủy được đơn trước khi shipper lấy hàng.", 409],
    ["ORDER_TRANSPORT_STARTED", "Đơn đã có chặng vận chuyển bắt đầu nên không thể hủy.", 409],
    ["CANCEL_REASON_REQUIRED", "Cần nhập lý do hủy đơn.", 400],
    ["REFUND_NOTE_REQUIRED", "Đơn đã thu phí vận chuyển. Hãy nhập ghi chú hoàn phí để hủy đơn.", 400],
  ];
  for (const [code, text, status] of rules) {
    if (message.includes(code)) return { text, status };
  }
  return null;
}
