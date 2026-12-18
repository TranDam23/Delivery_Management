// API /api/guest/orders: Khách tạo đơn không cần tài khoản.

import { randomUUID } from "node:crypto";
import { after, type NextRequest } from "next/server";
import { autoAssignQuietly } from "@/lib/auto-assign";
import { BlockchainEventType } from "@delivery/shared";
import type { Json } from "@delivery/database";
import { fail, ok } from "@/lib/api-response";
import { queueBlockchainEvent } from "@/lib/blockchain/queue-event";
import { triggerImmediateBlockchainDispatch } from "@/lib/blockchain/immediate-trigger";
import { guestOrderSchema } from "@/lib/guest-order-schema";
import { SHIPPING_PAYEE_FIELDS, type PaymentMethodAvailability } from "@/lib/payment-accounts";
import { isQrPaymentMethod, RECEIVER_CASH_ONLY_MESSAGE, requiresPrepayment } from "@/lib/shipping-payment";
import { calculateShippingFee, isServiceAvailable } from "@/lib/shipping-fee";
import { zoneForProvinces } from "@/lib/shipping-zone";
import { loadPricingConfig } from "@/lib/shipping-pricing";
import { verifyGuestEmailOtp } from "@/lib/guest-email-otp";
import { takePublicLookupSlot } from "@/lib/public-lookup-limit";
import { createAutomaticShipmentRoute } from "@/lib/shipment-route-planner";
import { normalizeArea, selectNearestWarehouse } from "@/lib/shipment-routing";
import { suspendedAreaError } from "@/lib/area-catalog";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { fetchActiveCommuneWarehouses } from "@/lib/warehouse-queries";

/** Kho dùng khi khách tạo đơn. */
interface Warehouse {
  id: string; code: string; name: string; province: string;
  district: string | null; ward: string | null;
  latitude: number | null; longitude: number | null;
}

/** Phương thức QR đang có tài khoản nhận tiền; null khi không đọc được. */
async function loadAvailability(): Promise<PaymentMethodAvailability | null> {
  const { data, error } = await getSupabaseServiceClient().from("payment_accounts").select("kind").eq("is_active", true);
  if (error) return null;
  return { vietqr: data.some((row) => row.kind === "bank"), momo: data.some((row) => row.kind === "momo") };
}

/** GET /api/guest/orders — khách vãng lai xem phương thức nào dùng được (không lộ số tài khoản). */
export async function GET() {
  return ok(await loadAvailability() ?? { vietqr: false, momo: false });
}

/** Khách tạo đơn không cần tài khoản. */
export async function POST(request: NextRequest) {
  after(() => autoAssignQuietly(null));
  const slot = await takePublicLookupSlot(request, { scope: "guest-create", limit: 10, windowSeconds: 600 });
  if (slot === "unavailable") return fail("Dịch vụ tạo đơn tạm thời chưa sẵn sàng.", 503);
  if (slot === "limited") return fail("Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.", 429);

  const parsed = guestOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Thông tin đơn hàng không hợp lệ.");
  const input = parsed.data;
  if ((input.shippingFeePayer === undefined) !== (input.shippingPaymentMethod === undefined)) {
    return fail("Cần chọn cả người trả và phương thức thanh toán phí vận chuyển.", 400);
  }
  if (isQrPaymentMethod(input.shippingPaymentMethod)) {
    if (input.shippingFeePayer === "receiver") return fail(RECEIVER_CASH_ONLY_MESSAGE, 400);
    const available = await loadAvailability();
    if (!available) return fail("Chưa kiểm tra được tài khoản nhận tiền lúc này.", 503);
    if (!available[input.shippingPaymentMethod]) return fail("Chưa cấu hình tài khoản nhận tiền cho phương thức này. Vui lòng chọn tiền mặt.", 409);
  }
  const { data: warehouses, error: warehousesError } = await fetchActiveCommuneWarehouses<Warehouse>(
    "id, code, name, province, district, ward, latitude, longitude",
  );
  if (warehousesError) return fail("Không tải được dữ liệu kho.", 503);

  /** Kiểm tra địa chỉ có kho phục vụ. */
  function validLocation(address: typeof input.sender): boolean {
    return warehouses.some((warehouse) =>
      normalizeArea(warehouse.province) === normalizeArea(address.province)
      && normalizeArea(warehouse.ward) === normalizeArea(address.ward)
      && (!address.district || !warehouse.district || normalizeArea(warehouse.district) === normalizeArea(address.district)));
  }
  if (!validLocation(input.sender) || !validLocation(input.receiver)) {
    return fail("Địa chỉ gửi/nhận không khớp tỉnh, quận/huyện và xã/phường trong mạng kho. Vui lòng chọn lại.");
  }

  const pickup = selectNearestWarehouse(input.sender, warehouses);
  const delivery = selectNearestWarehouse(input.receiver, warehouses);
  if (!pickup || !delivery) return fail("Chưa có kho hoạt động phục vụ địa chỉ gửi hoặc nhận.");

  const suspendedError = await suspendedAreaError([
    { title: "Địa chỉ gửi", province: input.sender.province, district: input.sender.district, ward: input.sender.ward },
    { title: "Địa chỉ nhận", province: input.receiver.province, district: input.receiver.district, ward: input.receiver.ward },
  ]);
  if (suspendedError) return fail(suspendedError);

  let zone;
  try { zone = await zoneForProvinces(input.sender.province, input.receiver.province); }
  catch { return fail("Chưa tính được phạm vi tuyến lúc này.", 503); }
  const pricing = await loadPricingConfig();
  if (!isServiceAvailable(input.serviceType, zone, pricing)) return fail("Dịch vụ giao trong ngày chỉ áp dụng nội tỉnh. Hãy chọn dịch vụ khác.");

  let verified: { userId: string } | null;
  try { verified = await verifyGuestEmailOtp(input.email, input.otp); }
  catch { return fail("Dịch vụ xác thực email chưa sẵn sàng.", 503); }
  if (!verified) return fail("Mã OTP không đúng hoặc đã hết hạn.", 401);

  const trackingCode = `DH${new Date().toISOString().slice(0, 10).replace(/-/g, "")}${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
  const payload = {
    email: input.email,
    sender: input.sender,
    receiver: input.receiver,
    serviceType: input.serviceType,
    shippingFeePayer: input.shippingFeePayer,
    shippingPaymentMethod: input.shippingPaymentMethod,
    codAmount: input.codAmount,
    note: input.note,
    item: input.item,
    trackingCode,
    pickupWarehouseId: pickup.id,
    deliveryWarehouseId: delivery.id,
    totalFee: calculateShippingFee(input.serviceType, [{ weight: input.item.weight ?? undefined, length: input.item.length ?? undefined, width: input.item.width ?? undefined, height: input.item.height ?? undefined, quantity: input.item.quantity }], zone, pricing, {
      pickup: { province: input.sender.province, ward: input.sender.ward },
      delivery: { province: input.receiver.province, ward: input.receiver.ward },
    }),
    verifiedAuthUserId: verified.userId,
  };
  const { data, error } = await getSupabaseServiceClient().rpc("create_guest_order", { p_payload: payload as Json });
  if (error || !data?.[0]) {
    console.error("Guest order creation failed", { code: error?.code, message: error?.message });
    return fail("Chưa tạo được đơn hàng. Vui lòng liên hệ hỗ trợ và không gửi lại trước khi kiểm tra mã đơn.", 503);
  }
  const order = data[0];
  const outboxResult = await queueBlockchainEvent({
    orderId: order.order_id, trackingCode, eventType: BlockchainEventType.ORDER_CREATED,
    performedBy: order.actor_id,
    payload: { guest: true, pickupWarehouseId: pickup.id, deliveryWarehouseId: delivery.id },
  });
  if (outboxResult.status === "queued") {
    triggerImmediateBlockchainDispatch(outboxResult.eventId);
  }
  const route = await createAutomaticShipmentRoute(order.order_id);
  if (route.error) console.error("Guest order route pending repair", { orderId: order.order_id, error: route.error });
  // Trả trước: gửi kèm thông tin để hiện mã QR ngay sau khi tạo đơn.
  let payment: Record<string, unknown> | null = null;
  if (requiresPrepayment(input.shippingFeePayer, input.shippingPaymentMethod)) {
    const { data: created, error: paymentError } = await getSupabaseServiceClient().from("orders")
      .select(`total_fee, shipping_payment_method, ${SHIPPING_PAYEE_FIELDS}`).eq("id", order.order_id).maybeSingle();
    if (paymentError) console.error("Loading guest payment info failed", { orderId: order.order_id, message: paymentError.message });
    payment = created;
  }
  return ok({ trackingCode, routeStatus: route.error ? "PENDING_REPAIR" : "AUTO_PLANNED", payment }, 201);
}
