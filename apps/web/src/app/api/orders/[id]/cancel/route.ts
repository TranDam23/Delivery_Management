// API /api/orders/[id]/cancel: Hủy đơn hàng.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { BlockchainEventType, canCancelOrderStatus, orderNotCancellableMessage } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getAuthFromRequest } from "@/lib/auth";
import { ok, fail } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { queueBlockchainEvent } from "@/lib/blockchain/queue-event";
import { checkOrderModifyAccess, mapOrderModifyError } from "@/lib/order-modify-access";

/** Tham số trên đường dẫn API. */
interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Kiểm tra lý do hủy đơn. */
const cancelSchema = z.object({
  reason: z.string().trim().min(5, "Lý do hủy cần ít nhất 5 ký tự").max(500),
  refund_note: z.string().trim().max(500).optional(),
}).strict();

/**
 * POST /api/orders/:id/cancel — hủy đơn (YeuCau 3.1.3.3 và 3.1.3.6).
 * Chỉ hủy trước khi lấy hàng (CREATED/PENDING_ASSIGNMENT/ASSIGNED). Đơn đã thu phí vận chuyển phải kèm
 * ghi chú hoàn phí. Database kiểm tra lại toàn bộ điều kiện trong RPC cancel_order.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);

  const parsedOrderId = z.string().uuid().safeParse((await params).id);
  if (!parsedOrderId.success) return fail("Mã đơn hàng không hợp lệ.", 400);
  const orderId = parsedOrderId.data.toLowerCase();

  const parsed = cancelSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu hủy đơn không hợp lệ.", 400);

  const supabase = getSupabaseServiceClient();
  const access = await checkOrderModifyAccess(supabase, auth, orderId);
  if (!access.allowed) return fail(access.error, access.status);
  const { order } = access;

  if (!canCancelOrderStatus(order.statusCode)) return fail(orderNotCancellableMessage(order.statusCode), 409);

  const { data: rows, error: rpcError } = await supabase.rpc("cancel_order", {
    p_order_id: orderId,
    p_actor: auth.userId,
    p_reason: parsed.data.reason,
    p_refund_note: parsed.data.refund_note ?? null,
  });
  if (rpcError) {
    const mapped = mapOrderModifyError(rpcError.message);
    if (mapped) return fail(mapped.text, mapped.status);
    console.error("Cancelling order failed", { orderId, code: rpcError.code, message: rpcError.message });
    return fail("Không thể hủy đơn hàng.", 500);
  }
  const result = rows?.[0];
  const refundRequired = Boolean(result?.refund_required);
  const previousStatus = result?.previous_status ?? order.statusCode;

  // Ghi mốc lên blockchain là việc phụ: lỗi hay tắt ghi chain không làm hỏng việc hủy đơn.
  await queueBlockchainEvent({
    orderId,
    trackingCode: order.trackingCode,
    eventType: BlockchainEventType.CANCELLED,
    performedBy: auth.userId,
    payload: { reason: parsed.data.reason, previousStatus, refundRequired },
  });
  await writeAuditLog({
    userId: auth.userId,
    action: "ORDER_CANCELLED",
    entityType: "order",
    entityId: orderId,
    oldData: { status: previousStatus },
    newData: { status: "CANCELLED", reason: parsed.data.reason, refundRequired, refundNote: parsed.data.refund_note ?? null },
    request,
  });

  return ok({ id: orderId, trackingCode: order.trackingCode, refundRequired });
}
