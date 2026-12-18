// API /api/orders/[id]: Chi tiết đơn hàng.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { OrderEditLevel, RoleCode, ShipmentLegType, orderEditLevel, orderNotEditableMessage } from "@delivery/shared";
import type { Json } from "@delivery/database";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getAuthFromRequest } from "@/lib/auth";
import { ok, fail } from "@/lib/api-response";
import { checkOrderViewAccess } from "@/lib/order-access";
import { buildOrderProgress } from "@/lib/order-progress";
import { getOrderLockInfo } from "@/lib/order-lock";
import { relationValue } from "@/lib/order-ui";
import { writeAuditLog } from "@/lib/audit";
import { checkOrderModifyAccess, mapOrderModifyError } from "@/lib/order-modify-access";
import { orderItemSchema } from "@/lib/order-item-schema";
import { calculateShippingFee, isServiceAvailable } from "@/lib/shipping-fee";
import { zoneForProvinces } from "@/lib/shipping-zone";
import { loadPricingConfig } from "@/lib/shipping-pricing";
import { requiresPrepayment } from "@/lib/shipping-payment";

/** Tham số trên đường dẫn API. */
interface RouteParams {
  params: Promise<{ id: string }>;
}

/** GET /api/orders/:id — chi tiet don hang + hang hoa + hanh trinh. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);

  const parsedOrderId = z.string().uuid().safeParse((await params).id);
  if (!parsedOrderId.success) return fail("Mã đơn hàng không hợp lệ.", 400);
  const orderId = parsedOrderId.data.toLowerCase();
  const supabase = getSupabaseServiceClient();

  let canConfirmReceipt = auth.roleCode === RoleCode.ADMIN;
  let isCustomerParticipant = false;
  if (auth.roleCode !== RoleCode.ADMIN) {
    const access = await checkOrderViewAccess(supabase, auth, orderId);
    if (!access.allowed) {
      if (access.status >= 500) {
        console.error("Checking order detail access failed", { orderId, error: access.error });
        return fail("Không thể kiểm tra quyền truy cập đơn hàng.", 500);
      }
      return fail(access.error, access.status);
    }
    canConfirmReceipt = access.canConfirmReceipt;
    isCustomerParticipant = access.isCustomerParticipant;
  }

  const { data: order, error } = await supabase
    .from("orders")
    .select(
      `id, tracking_code, qr_code, service_type, cod_amount, total_fee, shipping_fee_payer, shipping_payment_method, shipping_payment_status, shipping_payee_kind, shipping_payee_bank_bin, shipping_payee_bank_name, shipping_payee_account_number, shipping_payee_account_name, shipping_payee_qr_url, shipping_transferred_at, shipping_paid_at, return_fee, outbound_fee_paid_at, note, cancel_reason, cancelled_at, refund_note, sender_user_id,
       created_at, updated_at,
       order_statuses(code, name, is_final),
       order_items(id, item_name, item_type, quantity, weight, length, width, height, declared_value, note),
       pickup_warehouse:warehouses!orders_pickup_warehouse_id_fkey(id, code, name, ward, district, province, warehouse_level),
       delivery_warehouse:warehouses!orders_delivery_warehouse_id_fkey(id, code, name, ward, district, province, warehouse_level),
       sender:contacts!orders_sender_id_fkey(id, name, phone),
       receiver:contacts!orders_receiver_id_fkey(id, name, phone),
       pickup_address:addresses!orders_pickup_address_id_fkey(id, recipient_name, phone, address_line, ward, district, province),
       delivery_address:addresses!orders_delivery_address_id_fkey(id, recipient_name, phone, address_line, ward, district, province)`,
    )
    .eq("id", orderId)
    .maybeSingle();

  if (error) {
    console.error("Loading order detail failed", { orderId, error });
    return fail("Không thể tải chi tiết đơn hàng.", 500);
  }
  if (!order) return fail("Order not found", 404);

  const [
    { data: codTransaction, error: codError },
    { data: events, error: eventsError },
    { data: warehouseEvents, error: warehouseEventsError },
    { data: lastMileLeg, error: lastMileLegError },
    progressResult,
  ] = await Promise.all([
    Number(order.cod_amount) > 0
      ? supabase.from("cod_transactions").select("status, amount, collected_at, reconciled_at, remitted_at, handed_over_at")
          .eq("order_id", orderId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase.from("delivery_events")
      .select("id, event_time, location_lat, location_lng, note, image_url, order_statuses!delivery_events_status_id_fkey(code, name)")
      .eq("order_id", orderId)
      .order("event_time", { ascending: true })
      .order("id", { ascending: true }),
    supabase.from("warehouse_events")
      .select("id, event_time, event_type, package_condition, actual_weight_kg, warehouse:warehouses!warehouse_events_warehouse_id_fkey(name, province)")
      .eq("order_id", orderId)
      .order("event_time", { ascending: true })
      .order("id", { ascending: true }),
    supabase.from("shipment_legs")
      .select("id")
      .eq("order_id", orderId)
      .eq("leg_type", ShipmentLegType.LAST_MILE)
      .eq("is_return", false)
      .order("sequence_no", { ascending: false })
      .limit(1)
      .maybeSingle(),
    buildOrderProgress(supabase, orderId, {
      statusCode: relationValue(order.order_statuses)?.code ?? null,
      revealStaffNames: auth.roleCode === RoleCode.ADMIN || auth.roleCode === RoleCode.DISPATCHER,
    }),
  ]);

  if (codError) {
    console.error("Loading order COD transaction failed", { orderId, error: codError });
    return fail("Không thể tải thông tin COD.", 500);
  }
  if (eventsError) {
    console.error("Loading delivery history failed", { orderId, error: eventsError });
    return fail("Không thể tải lịch sử giao nhận.", 500);
  }

  if (warehouseEventsError) {
    console.error("Loading warehouse history failed", { orderId, error: warehouseEventsError });
    return fail("Không thể tải lịch sử tại kho.", 500);
  }

  if (lastMileLegError) {
    console.error("Loading last-mile leg failed", { orderId, error: lastMileLegError });
    return fail("Không thể tải chặng giao cuối.", 500);
  }

  let receiverConfirmation: { confirmedAt: string | null } = { confirmedAt: null };
  if (lastMileLeg) {
    const { data: delivery, error: deliveryError } = await supabase
      .from("deliveries")
      .select("received_at")
      .eq("shipment_leg_id", lastMileLeg.id)
      .maybeSingle();
    if (deliveryError) {
      console.error("Loading receiver confirmation failed", { orderId, error: deliveryError });
      return fail("Không thể tải xác nhận nhận hàng.", 500);
    }
    receiverConfirmation = { confirmedAt: delivery?.received_at ?? null };
  }

  if (progressResult.error) console.error("Loading order progress failed", { orderId, error: progressResult.error });

  const canModify = auth.roleCode === RoleCode.ADMIN || auth.roleCode === RoleCode.DISPATCHER
    || (auth.roleCode === RoleCode.CUSTOMER && order.sender_user_id === auth.userId);
  const publicOrder: Omit<typeof order, "sender_user_id"> & { sender_user_id?: string | null } = { ...order };
  delete publicOrder.sender_user_id;

  return ok({ order: publicOrder, canModify, events: events ?? [], warehouseEvents: warehouseEvents ?? [], receiverConfirmation, canConfirmReceipt, codTransaction, viewerRole: auth.roleCode, isCustomerParticipant, progress: progressResult.progress, deliveryLock: await getOrderLockInfo(orderId) });
}

/** Kiểm tra dữ liệu sửa đơn. */
const patchOrderSchema = z.object({
  note: z.string().trim().max(1000).nullable().optional(),
  receiver_phone: z.string().trim().regex(/^0\d{9}$/, "Số điện thoại phải có 10 chữ số và bắt đầu bằng 0").optional(),
  cod_amount: z.number().finite().nonnegative().max(999999999999.99)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001, "COD tối đa hai chữ số thập phân").optional(),
  service_type: z.enum(["standard", "express", "same_day"]).optional(),
  items: z.array(orderItemSchema).min(1).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Không có thông tin nào để cập nhật.");

/**
 * PATCH /api/orders/:id — sửa đơn có điều kiện (YeuCau 3.1.3.3).
 * CREATED/PENDING_ASSIGNMENT: sửa đủ. ASSIGNED: chỉ ghi chú và SĐT người nhận.
 * Từ PICKED_UP trở đi: từ chối. Database kiểm tra lại trong RPC update_order_details.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);

  const parsedOrderId = z.string().uuid().safeParse((await params).id);
  if (!parsedOrderId.success) return fail("Mã đơn hàng không hợp lệ.", 400);
  const orderId = parsedOrderId.data.toLowerCase();

  const parsed = patchOrderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu sửa đơn không hợp lệ.", 400);
  const input = parsed.data;

  const supabase = getSupabaseServiceClient();
  const access = await checkOrderModifyAccess(supabase, auth, orderId);
  if (!access.allowed) return fail(access.error, access.status);
  const { order } = access;

  const level = orderEditLevel(order.statusCode);
  if (level === OrderEditLevel.NONE) return fail(orderNotEditableMessage(order.statusCode), 409);
  const touchesLockedField = input.items !== undefined || input.cod_amount !== undefined || input.service_type !== undefined;
  if (level === OrderEditLevel.LIMITED && touchesLockedField) {
    return fail("Đơn đã phân công nên chỉ sửa được ghi chú và số điện thoại người nhận.", 409);
  }

  const changes: Record<string, unknown> = {};
  if (input.note !== undefined) changes.note = input.note ?? "";
  if (input.receiver_phone !== undefined) changes.receiver_phone = input.receiver_phone;

  if (level === OrderEditLevel.FULL) {
    if (input.cod_amount !== undefined) changes.cod_amount = input.cod_amount;
    if (input.service_type !== undefined) changes.service_type = input.service_type;

    if (input.items !== undefined || input.service_type !== undefined) {
      const pickup = order.pickupAddress;
      const delivery = order.deliveryAddress;
      if (!pickup?.province || !delivery?.province) return fail("Đơn thiếu địa chỉ nên không tính lại được phí.", 409);

      let feeItems = input.items;
      if (!feeItems) {
        const { data: currentItems, error: itemsError } = await supabase.from("order_items")
          .select("item_name, item_type, quantity, weight, length, width, height, declared_value, note")
          .eq("order_id", orderId);
        if (itemsError) return fail("Không thể tải hàng hóa hiện tại.", 500);
        feeItems = (currentItems ?? []).map((item) => ({
          item_name: item.item_name,
          item_type: item.item_type ?? undefined,
          quantity: item.quantity,
          weight: Number(item.weight ?? 0),
          length: item.length === null ? undefined : Number(item.length),
          width: item.width === null ? undefined : Number(item.width),
          height: item.height === null ? undefined : Number(item.height),
          declared_value: item.declared_value === null ? undefined : Number(item.declared_value),
          note: item.note ?? undefined,
        }));
      }

      const serviceType = input.service_type ?? (order.serviceType as "standard" | "express" | "same_day");
      let zone;
      try {
        zone = await zoneForProvinces(pickup.province, delivery.province);
      } catch {
        return fail("Chưa tính được phạm vi tuyến lúc này. Vui lòng thử lại.", 503);
      }
      const pricing = await loadPricingConfig();
      if (!isServiceAvailable(serviceType, zone, pricing)) {
        return fail("Dịch vụ giao trong ngày chỉ áp dụng nội tỉnh. Hãy chọn dịch vụ khác.", 400);
      }
      changes.total_fee = calculateShippingFee(serviceType, feeItems, zone, pricing, {
        pickup: { province: pickup.province, ward: pickup.ward ?? "" },
        delivery: { province: delivery.province, ward: delivery.ward ?? "" },
      });
    }
  }

  // Đơn trả trước đã trả (hoặc đã báo chuyển khoản) thì số tiền phải giữ nguyên.
  if (changes.total_fee !== undefined && (order.shippingPaymentStatus === "paid" || order.shippingTransferredAt)) {
    const { data: money, error: moneyError } = await supabase.from("orders")
      .select("total_fee, shipping_fee_payer, shipping_payment_method").eq("id", orderId).maybeSingle();
    if (moneyError || !money) return fail("Không thể kiểm tra phí của đơn.", 500);
    if (requiresPrepayment(money.shipping_fee_payer, money.shipping_payment_method) && Number(money.total_fee) !== Number(changes.total_fee)) {
      return fail("Người gửi đã chuyển khoản phí vận chuyển nên không sửa được hàng hóa hay dịch vụ làm đổi phí. Hãy hủy đơn (hoàn tiền) rồi tạo đơn mới.", 409);
    }
  }

  const { data: result, error: rpcError } = await supabase.rpc("update_order_details", {
    p_order_id: orderId,
    p_changes: changes as Json,
    p_items: (level === OrderEditLevel.FULL && input.items ? input.items : null) as Json,
  });
  if (rpcError) {
    const mapped = mapOrderModifyError(rpcError.message);
    if (mapped) return fail(mapped.text, mapped.status);
    console.error("Updating order failed", { orderId, code: rpcError.code, message: rpcError.message });
    return fail("Không thể cập nhật đơn hàng.", 500);
  }

  const previous = (result as { old?: unknown; mode?: string } | null) ?? {};
  await writeAuditLog({
    userId: auth.userId,
    action: "ORDER_UPDATED",
    entityType: "order",
    entityId: orderId,
    oldData: previous.old,
    newData: { ...changes, items: input.items ?? undefined, mode: previous.mode, status: order.statusCode },
    request,
  });
  return ok({ id: orderId, trackingCode: order.trackingCode, mode: previous.mode ?? level });
}
