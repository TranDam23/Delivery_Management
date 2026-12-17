// API /api/orders/[id]/return-request: Yêu cầu trả hàng sau khi đã nhận.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { looseDb } from "@/lib/correction-service";
import { createDamageReport, lastMileShipperOf } from "@/lib/damage-reports";
import { checkOrderViewAccess } from "@/lib/order-access";
import { relationValue } from "@/lib/order-ui";
import {
  MAX_RETURN_IMAGES, MIN_DESCRIPTION_LENGTH, RETURN_REASONS, returnBlockedReason, returnDeadline, type ReturnReasonCode,
} from "@/lib/return-rules";
import {
  createReturnOrder, deliveredAt, isReturnOrder, loadReturnOrder, loadReturnRequest, notifyReturn, returnWindowDays,
} from "@/lib/return-service";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

interface RouteParams { params: Promise<{ id: string }> }

const createSchema = z.object({
  reason_code: z.enum(Object.keys(RETURN_REASONS) as [ReturnReasonCode, ...ReturnReasonCode[]]),
  description: z.string().trim().min(MIN_DESCRIPTION_LENGTH, `Mô tả lý do tối thiểu ${MIN_DESCRIPTION_LENGTH} ký tự`).max(1000),
  image_urls: z.array(z.string().url().startsWith("https://res.cloudinary.com/")).min(1, "Cần ít nhất một ảnh chứng minh").max(MAX_RETURN_IMAGES),
});

const actionSchema = z.object({
  action: z.enum(["sender_accept", "sender_reject", "approve", "reject", "cod_refunded"]),
  note: z.string().trim().max(1000).optional(),
});

/** Đơn, quyền xem và vai trò của người đang thao tác. */
async function loadContext(request: NextRequest, params: RouteParams["params"]) {
  const auth = getAuthFromRequest(request);
  if (!auth) return { response: fail("Unauthorized", 401) };
  const parsedId = z.string().uuid().safeParse((await params).id);
  if (!parsedId.success) return { response: fail("Mã đơn hàng không hợp lệ.", 400) };
  const orderId = parsedId.data;
  const db = getSupabaseServiceClient();
  const access = await checkOrderViewAccess(db, auth, orderId);
  if (!access.allowed) return { response: fail(access.error, access.status) };
  const { data: order, error } = await db.from("orders")
    .select("id, tracking_code, cod_amount, sender_user_id, receiver_user_id, pickup_warehouse_id, delivery_warehouse_id, order_statuses(code)")
    .eq("id", orderId).maybeSingle();
  if (error) return { response: fail("Không thể đọc đơn hàng.", 500) };
  if (!order) return { response: fail("Không tìm thấy đơn hàng.", 404) };
  const isStaff = auth.roleCode === RoleCode.ADMIN || auth.roleCode === RoleCode.DISPATCHER;
  const isCustomer = auth.roleCode === RoleCode.CUSTOMER;
  return {
    auth, order, orderId, isStaff,
    // Người nhận/gửi không có tài khoản thì Admin, điều phối viên ghi nhận thay (qua điện thoại, tại quầy).
    asReceiver: (isCustomer && order.receiver_user_id === auth.userId) || (isStaff && !order.receiver_user_id),
    asSender: (isCustomer && order.sender_user_id === auth.userId) || (isStaff && !order.sender_user_id),
    isParty: isStaff || (isCustomer && (order.sender_user_id === auth.userId || order.receiver_user_id === auth.userId)),
  };
}

/** GET — yêu cầu hiện có và những việc người xem được làm. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const context = await loadContext(request, params);
  if ("response" in context) return context.response;
  const { order, orderId, isStaff, asReceiver, asSender, isParty } = context;
  if (!isParty) return fail("Forbidden", 403);
  try {
    const current = await loadReturnRequest(orderId);
    const returnOrder = await loadReturnOrder(current?.return_order_id ?? null);
    const reopenable = current?.status === "APPROVED" && returnOrder?.statusCode === "CANCELLED";
    const windowDays = await returnWindowDays();
    const delivered = await deliveredAt(orderId);
    const blocked = current && !reopenable ? "Đơn đã có yêu cầu trả hàng." : returnBlockedReason({
      statusCode: relationValue(order.order_statuses)?.code ?? null, deliveredAt: delivered, windowDays, now: new Date(), isReturnOrder: await isReturnOrder(orderId),
    });
    return ok({
      request: current, returnOrder, deadline: returnDeadline(delivered, windowDays),
      canRequest: asReceiver && !blocked,
      canSenderRespond: asSender && current?.status === "PENDING_SENDER",
      canReview: isStaff && current?.status === "PENDING_REVIEW",
      canMarkRefunded: isStaff && current?.status === "APPROVED" && current.cod_action !== "NONE" && !current.cod_refunded_at && returnOrder?.statusCode === "DELIVERED",
    });
  } catch (error) {
    console.error("Loading return request failed", { orderId, error });
    return fail("Không thể tải yêu cầu trả hàng.", 500);
  }
}

/** POST — người nhận gửi yêu cầu trả hàng kèm lý do và ảnh. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const context = await loadContext(request, params);
  if ("response" in context) return context.response;
  const { auth, order, orderId, asReceiver } = context;
  if (!asReceiver) return fail("Chỉ người nhận của đơn được yêu cầu trả hàng.", 403);
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", 400);
  const db = looseDb();

  const current = await loadReturnRequest(orderId);
  if (current) {
    const returnOrder = await loadReturnOrder(current.return_order_id);
    if (current.status !== "APPROVED" || returnOrder?.statusCode !== "CANCELLED") return fail("Đơn đã có yêu cầu trả hàng.", 409);
    await db.from("return_requests").update({ status: "CANCELLED" }).eq("id", current.id);
  }
  const blocked = returnBlockedReason({
    statusCode: relationValue(order.order_statuses)?.code ?? null, deliveredAt: await deliveredAt(orderId),
    windowDays: await returnWindowDays(), now: new Date(), isReturnOrder: await isReturnOrder(orderId),
  });
  if (blocked) return fail(blocked, 409);

  const { data: createdRequest, error } = await db.from("return_requests")
    .insert({ order_id: orderId, requested_by: auth.userId, ...parsed.data }).select("id").single();
  if (error || !createdRequest) {
    if (error?.code === "23505") return fail("Đơn đã có yêu cầu trả hàng.", 409);
    console.error("Creating return request failed", { orderId, message: error?.message });
    return fail("Không gửi được yêu cầu trả hàng.", 500);
  }
  // Người nhận báo hàng hư hỏng: shipper đã giao hàng chịu trách nhiệm, việc kết luận để điều phối viên giải quyết sau.
  if (parsed.data.reason_code === "DAMAGED") {
    const damageReport = await createDamageReport({
      orderId,
      stage: "RECEIVER_REPORT",
      reportedBy: auth.userId,
      description: parsed.data.description,
      imageUrls: parsed.data.image_urls,
      returnRequestId: (createdRequest as { id: string }).id,
      responsibleUserId: await lastMileShipperOf(orderId),
      request,
    });
    if ("error" in damageReport) console.error("Create damage report failed", { orderId, error: damageReport.error });
  }
  await notifyReturn({
    orderId,
    userIds: [order.sender_user_id],
    // Người gửi không có tài khoản: điều phối viên liên hệ và ghi nhận thay.
    staffWarehouseIds: order.sender_user_id ? undefined : [order.delivery_warehouse_id, order.pickup_warehouse_id],
    title: "Người nhận yêu cầu trả hàng",
    message: `Đơn ${order.tracking_code}: ${RETURN_REASONS[parsed.data.reason_code].label}. Cần người gửi xác nhận.`,
  });
  await writeAuditLog({ userId: auth.userId, action: "RETURN_REQUESTED", entityType: "order", entityId: orderId, newData: parsed.data, request });
  return ok({ created: true }, 201);
}

/** PATCH — người gửi xác nhận, điều phối viên duyệt, ghi nhận đã hoàn tiền hàng. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const context = await loadContext(request, params);
  if ("response" in context) return context.response;
  const { auth, order, orderId, isStaff, asSender } = context;
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Dữ liệu không hợp lệ.", 400);
  const { action, note } = parsed.data;
  const current = await loadReturnRequest(orderId);
  if (!current) return fail("Đơn chưa có yêu cầu trả hàng.", 404);
  const db = looseDb();
  const now = new Date().toISOString();
  const warehouses = [order.delivery_warehouse_id, order.pickup_warehouse_id];

  /** Đổi trạng thái chỉ khi yêu cầu còn đúng bước, tránh hai người thao tác cùng lúc. */
  async function move(fromStatus: string, changes: Record<string, unknown>): Promise<boolean> {
    const { data, error } = await db.from("return_requests").update(changes).eq("id", current!.id).eq("status", fromStatus).select("id").maybeSingle();
    if (error) throw new Error(error.message);
    return Boolean(data);
  }
  const stale = () => fail("Yêu cầu vừa được xử lý. Hãy làm mới trang.", 409);

  try {
    if (action === "sender_accept" || action === "sender_reject") {
      if (!asSender) return fail("Chỉ người gửi của đơn được xác nhận.", 403);
      const accepted = action === "sender_accept";
      // Từ chối phải có lý do; ghi nhận thay người gửi phải ghi đã xác nhận bằng cách nào.
      if ((!accepted || isStaff) && !note) return fail(isStaff ? "Ghi rõ đã liên hệ người gửi thế nào." : "Cần nêu lý do không đồng ý.", 400);
      if (!await move("PENDING_SENDER", { status: accepted ? "PENDING_REVIEW" : "SENDER_REJECTED", sender_note: note ?? null, sender_responded_by: auth.userId, sender_responded_at: now })) return stale();
      await notifyReturn({
        orderId, userIds: [order.receiver_user_id], staffWarehouseIds: accepted ? warehouses : undefined,
        title: accepted ? "Người gửi đồng ý nhận hàng trả" : "Người gửi không đồng ý trả hàng",
        message: `Đơn ${order.tracking_code}: ${accepted ? "chờ điều phối viên duyệt." : note}`,
      });
    } else if (action === "reject") {
      if (!isStaff) return fail("Forbidden", 403);
      if (!note) return fail("Cần nêu lý do từ chối.", 400);
      if (!await move("PENDING_REVIEW", { status: "REJECTED", review_note: note, reviewed_by: auth.userId, reviewed_at: now })) return stale();
      await notifyReturn({ orderId, userIds: [order.receiver_user_id, order.sender_user_id], title: "Yêu cầu trả hàng bị từ chối", message: `Đơn ${order.tracking_code}: ${note}` });
    } else if (action === "approve") {
      if (!isStaff) return fail("Forbidden", 403);
      const { data: cod, error: codError } = await db.from("cod_transactions").select("remitted_at").eq("order_id", orderId).maybeSingle();
      if (codError) throw new Error(codError.message);
      const codAction = Number(order.cod_amount) <= 0 ? "NONE" : cod?.remitted_at ? "SENDER_REFUNDS" : "REFUND_RECEIVER";
      if (!await move("PENDING_REVIEW", { status: "APPROVED", review_note: note ?? null, reviewed_by: auth.userId, reviewed_at: now, cod_action: codAction })) return stale();
      let returnOrder;
      try {
        returnOrder = await createReturnOrder(current, auth.userId);
      } catch (error) {
        await move("APPROVED", { status: "PENDING_REVIEW" });
        console.error("Creating return order failed", { orderId, error });
        return fail("Chưa tạo được đơn hoàn. Vui lòng thử duyệt lại.", 500);
      }
      await db.from("return_requests").update({ return_order_id: returnOrder.id }).eq("id", current.id);
      // Hàng hư hỏng do vận chuyển: ghi nhận đã duyệt hoàn để báo cáo hiển thị đúng và phí hoàn được miễn.
      if (current.reason_code === "DAMAGED") {
        await db.from("damage_reports").update({ return_approved_by: auth.userId, return_approved_at: now }).eq("return_request_id", current.id);
      }
      await notifyReturn({
        orderId, userIds: [order.receiver_user_id, order.sender_user_id],
        title: "Đã duyệt trả hàng",
        message: `Đơn ${order.tracking_code}: đơn hoàn ${returnOrder.tracking_code} đã được tạo, shipper sẽ đến lấy hàng.`,
      });
    } else {
      if (!isStaff) return fail("Forbidden", 403);
      if (!note) return fail("Ghi rõ cách hoàn tiền (mã giao dịch, tiền mặt...).", 400);
      const returnOrder = await loadReturnOrder(current.return_order_id);
      if (current.status !== "APPROVED" || current.cod_action === "NONE" || current.cod_refunded_at) return stale();
      if (returnOrder?.statusCode !== "DELIVERED") return fail("Chỉ ghi nhận hoàn tiền khi người gửi đã nhận lại hàng.", 409);
      if (!await move("APPROVED", { cod_refunded_at: now, cod_refunded_by: auth.userId, cod_refund_note: note })) return stale();
      await notifyReturn({ orderId, userIds: [order.receiver_user_id], title: "Đã hoàn tiền hàng", message: `Đơn ${order.tracking_code}: ${note}` });
    }
  } catch (error) {
    console.error("Updating return request failed", { orderId, action, error });
    return fail("Không cập nhật được yêu cầu trả hàng.", 500);
  }
  await writeAuditLog({ userId: auth.userId, action: `RETURN_${action.toUpperCase()}`, entityType: "order", entityId: orderId, newData: { note: note ?? null }, request });
  return ok({ updated: true });
}
