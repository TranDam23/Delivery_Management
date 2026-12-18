// Đọc dữ liệu yêu cầu trả hàng, gửi thông báo và tạo đơn hoàn (chỉ chạy phía máy chủ).

import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import { autoAssignQuietly } from "@/lib/auto-assign";
import { BlockchainEventType, OrderStatusCode } from "@delivery/shared";
import type { Json } from "@delivery/database";
import { triggerImmediateBlockchainDispatch } from "@/lib/blockchain/immediate-trigger";
import { hashEventPayload } from "@/lib/blockchain/record-event";
import { looseDb } from "@/lib/correction-service";
import { relationValue } from "@/lib/order-ui";
import { DEFAULT_RETURN_WINDOW_DAYS, returnFeeWaived, returnOrderFeePayer, type ReturnReasonCode, type ReturnStatus } from "@/lib/return-rules";
import { calculateShippingFee } from "@/lib/shipping-fee";
import { loadPricingConfig } from "@/lib/shipping-pricing";
import { zoneForProvinces } from "@/lib/shipping-zone";
import { createAutomaticShipmentRoute } from "@/lib/shipment-route-planner";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

export interface ReturnRequestRow {
  id: string; order_id: string; status: ReturnStatus; reason_code: ReturnReasonCode; description: string; image_urls: string[];
  requested_by: string; requested_at: string; sender_note: string | null; sender_responded_at: string | null;
  review_note: string | null; reviewed_at: string | null; return_order_id: string | null;
  cod_action: "NONE" | "REFUND_RECEIVER" | "SENDER_REFUNDS"; cod_refunded_at: string | null; cod_refund_note: string | null;
}

/** Số ngày được yêu cầu trả hàng (Admin chỉnh trong Cấu hình hệ thống). */
export async function returnWindowDays(): Promise<number> {
  const { data } = await looseDb().from("system_settings").select("value").eq("key", "RETURN_WINDOW_DAYS").maybeSingle();
  const value = Number(data?.value);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_RETURN_WINDOW_DAYS;
}

/** Thời điểm giao thành công (mốc DELIVERED trên hành trình). */
export async function deliveredAt(orderId: string): Promise<string | null> {
  const { data, error } = await looseDb().from("delivery_events")
    .select("event_time, order_statuses!delivery_events_status_id_fkey!inner(code)")
    .eq("order_id", orderId).eq("order_statuses.code", OrderStatusCode.DELIVERED)
    .order("event_time", { ascending: false }).limit(1);
  if (error) throw new Error(error.message);
  return data?.[0]?.event_time ?? null;
}

/** Yêu cầu trả hàng đang có của đơn (bỏ yêu cầu đã hủy). */
export async function loadReturnRequest(orderId: string): Promise<ReturnRequestRow | null> {
  const { data, error } = await looseDb().from("return_requests").select("*").eq("order_id", orderId).neq("status", "CANCELLED").maybeSingle();
  if (error) throw new Error(error.message);
  return (data as ReturnRequestRow | null) ?? null;
}

/** Đơn hoàn đi kèm yêu cầu, để hiện mã và trạng thái. */
export async function loadReturnOrder(returnOrderId: string | null): Promise<{ id: string; tracking_code: string; statusCode: string | null; statusName: string | null } | null> {
  if (!returnOrderId) return null;
  const { data, error } = await getSupabaseServiceClient().from("orders")
    .select("id, tracking_code, order_statuses(code, name)").eq("id", returnOrderId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const status = relationValue(data.order_statuses);
  return { id: data.id, tracking_code: data.tracking_code, statusCode: status?.code ?? null, statusName: status?.name ?? null };
}

/** Đơn này có phải là đơn hoàn của một yêu cầu khác không. */
export async function isReturnOrder(orderId: string): Promise<boolean> {
  const { data, error } = await looseDb().from("return_requests").select("id").eq("return_order_id", orderId).limit(1);
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

/**
 * Tiền COD của đơn có đang bị giữ vì yêu cầu trả hàng không (không được chuyển cho người gửi).
 * Đọc lỗi (ví dụ chưa chạy migration) thì không chặn.
 */
export async function isCodHeldForReturn(orderId: string): Promise<boolean> {
  try {
    const request = await loadReturnRequest(orderId);
    if (!request) return false;
    if (request.status === "PENDING_SENDER" || request.status === "PENDING_REVIEW") return true;
    if (request.status !== "APPROVED" || request.cod_action !== "REFUND_RECEIVER") return false;
    return (await loadReturnOrder(request.return_order_id))?.statusCode !== OrderStatusCode.CANCELLED;
  } catch (error) {
    console.error("Checking return hold failed", { orderId, error });
    return false;
  }
}

/** Thông báo cho một số người dùng, kèm Admin và điều phối viên của các kho khi cần. */
export async function notifyReturn(input: { orderId: string; userIds?: Array<string | null>; staffWarehouseIds?: Array<string | null>; title: string; message: string }): Promise<void> {
  const db = looseDb();
  const ids = new Set((input.userIds ?? []).filter((id): id is string => Boolean(id)));
  if (input.staffWarehouseIds) {
    const warehouses = input.staffWarehouseIds.filter(Boolean);
    const { data } = await db.from("users").select("id, warehouse_id, roles!inner(code)").eq("status", "active").in("roles.code", ["ADMIN", "DISPATCHER"]);
    for (const user of (data ?? []) as Array<{ id: string; warehouse_id: string | null; roles: { code: string } | { code: string }[] }>) {
      if (relationValue(user.roles)?.code === "ADMIN" || warehouses.includes(user.warehouse_id)) ids.add(user.id);
    }
  }
  if (ids.size === 0) return;
  const { error } = await db.from("notifications").insert([...ids].map((userId) => ({ user_id: userId, order_id: input.orderId, type: "system", title: input.title, message: input.message })));
  if (error) console.error("Creating return notification failed", error.message);
}

/**
 * Tạo đơn hoàn: đảo chiều đơn gốc, không COD, phí thu tiền mặt. Khóa chống tạo trùng là mã yêu cầu
 * nên duyệt lại sau lỗi vẫn ra đúng một đơn.
 */
export async function createReturnOrder(request: ReturnRequestRow, actorId: string): Promise<{ id: string; tracking_code: string }> {
  const db = getSupabaseServiceClient();
  const { data: original, error } = await db.from("orders")
    .select(`id, tracking_code, sender_id, receiver_id, sender_user_id, receiver_user_id, pickup_address_id, delivery_address_id,
      pickup_warehouse_id, delivery_warehouse_id,
      pickup_address:addresses!orders_pickup_address_id_fkey(province, ward),
      delivery_address:addresses!orders_delivery_address_id_fkey(province, ward),
      order_items(item_name, item_type, quantity, weight, length, width, height, declared_value, note)`)
    .eq("id", request.order_id).single();
  if (error || !original) throw new Error(error?.message ?? "Không tìm thấy đơn gốc");
  const from = relationValue(original.delivery_address);
  const to = relationValue(original.pickup_address);
  if (!from?.province || !to?.province) throw new Error("Đơn gốc thiếu địa chỉ nên không tính được phí hoàn");

  const items = (original.order_items ?? []).map((item) => ({
    item_name: item.item_name, item_type: item.item_type ?? undefined, quantity: item.quantity,
    weight: item.weight === null ? undefined : Number(item.weight),
    length: item.length === null ? undefined : Number(item.length),
    width: item.width === null ? undefined : Number(item.width),
    height: item.height === null ? undefined : Number(item.height),
    declared_value: item.declared_value === null ? undefined : Number(item.declared_value),
    note: item.note ?? undefined,
  }));
  const zone = await zoneForProvinces(from.province, to.province);
  // Hàng hư hỏng do vận chuyển: công ty chịu phí chiều hoàn, đơn hoàn không thu phí.
  const fee = returnFeeWaived(request.reason_code) ? 0 : calculateShippingFee("standard", items, zone, await loadPricingConfig(), {
    pickup: { province: from.province, ward: from.ward ?? "" },
    delivery: { province: to.province, ward: to.ward ?? "" },
  });
  const { data: status, error: statusError } = await db.from("order_statuses").select("id").eq("code", OrderStatusCode.CREATED).single();
  if (statusError || !status) throw new Error("Thiếu trạng thái CREATED");

  const orderId = randomUUID();
  const trackingCode = `DH${new Date().toISOString().slice(0, 10).replace(/-/g, "")}${randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
  const payer = returnOrderFeePayer(request.reason_code);
  const event = hashEventPayload({
    senderId: original.receiver_id, receiverId: original.sender_id,
    pickupAddressId: original.delivery_address_id, deliveryAddressId: original.pickup_address_id,
    serviceType: "standard", codAmount: 0, totalFee: fee, items, orderId, trackingCode,
    eventType: BlockchainEventType.ORDER_CREATED, performedBy: actorId,
  });
  const { data: rows, error: createError } = await db.rpc("create_order_with_items", {
    p_order: {
      id: orderId, tracking_code: trackingCode, qr_code: trackingCode,
      sender_id: original.receiver_id, receiver_id: original.sender_id,
      sender_user_id: null, receiver_user_id: null,
      pickup_address_id: original.delivery_address_id, delivery_address_id: original.pickup_address_id,
      pickup_warehouse_id: original.delivery_warehouse_id, delivery_warehouse_id: original.pickup_warehouse_id,
      service_type: "standard", cod_amount: 0, total_fee: fee,
      shipping_fee_payer: payer, shipping_payment_method: "cash",
      note: `Đơn hoàn của ${original.tracking_code}`, status_id: status.id, created_by: actorId,
      blockchain_event: { event_payload: event.payload, event_data_hash: event.hash },
    } as Json,
    p_items: items as unknown as Json,
    p_idempotency_key: request.id,
    p_request_hash: createHash("sha256").update(`return:${request.id}`).digest("hex"),
  });
  const created = rows?.[0];
  if (createError || !created) throw new Error(createError?.message ?? "Không tạo được đơn hoàn");

  // Hai bên thấy đơn hoàn trong tài khoản của mình (đảo vai).
  const { error: ownerError } = await db.from("orders")
    .update({ sender_user_id: original.receiver_user_id, receiver_user_id: original.sender_user_id }).eq("id", created.id);
  if (ownerError) console.error("Assigning return order accounts failed", { orderId: created.id, message: ownerError.message });

  if (created.was_created) {
    const { data: outbox } = await db.from("blockchain_events").select("id")
      .eq("order_id", created.id).eq("event_type", BlockchainEventType.ORDER_CREATED).maybeSingle();
    if (outbox) triggerImmediateBlockchainDispatch(outbox.id);
    // Lập tuyến lỗi thì đơn vẫn ở CREATED để điều phối viên lập bổ sung.
    const route = await createAutomaticShipmentRoute(created.id).catch((caught: unknown) => ({ error: String(caught), alreadyExists: false }));
    if (route.error && !route.alreadyExists) console.error("Return order route pending repair", { orderId: created.id, error: route.error });
    // Đơn hoàn cũng được tự phân công shipper còn slot như đơn thường.
    after(() => autoAssignQuietly(actorId));
  }
  return { id: created.id, tracking_code: created.tracking_code };
}
