// API /api/orders/[id]/feedback: Xem phản hồi của đơn.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { canReceiveFeedback, customerFeedbackSchema, feedbackAuthorRole } from "@/lib/order-feedback";

/** Tham số trên đường dẫn API. */
interface RouteParams {
  params: Promise<{ id: string }>;
}

/** Đơn hàng đọc từ database. */
interface OrderRow {
  id: string;
  sender_user_id: string | null;
  receiver_user_id: string | null;
  order_statuses: { code: string } | { code: string }[] | null;
}

/** Đọc đơn để nhận phản hồi. */
async function loadOrderForFeedback(orderId: string) {
  const db = getSupabaseServiceClient();
  const { data, error } = await db.from("orders")
    .select("id, sender_user_id, receiver_user_id, order_statuses(code)")
    .eq("id", orderId)
    .maybeSingle();
  if (error) return { db, order: null, statusCode: null, error: true as const };
  const order = data as OrderRow | null;
  const status = Array.isArray(order?.order_statuses) ? order?.order_statuses[0] : order?.order_statuses;
  return { db, order, statusCode: status?.code ?? null, error: false as const };
}

/** GET /api/orders/:id/feedback — ý kiến người dùng đã gửi cho đơn và khả năng gửi mới. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.CUSTOMER) return fail("Chỉ khách hàng mới gửi và xem ý kiến của mình", 403);
  const parsedId = z.string().uuid().safeParse((await params).id);
  if (!parsedId.success) return fail("Mã đơn hàng không hợp lệ.", 400);

  const { db, order, statusCode, error } = await loadOrderForFeedback(parsedId.data.toLowerCase());
  if (error) return fail("Không thể tải đơn hàng.", 500);
  if (!order || !feedbackAuthorRole(order, auth.userId)) return fail("Forbidden", 403);

  const { data, error: feedbackError } = await db.from("order_feedback")
    .select("id, kind, rating, category, message, author_role, created_at")
    .eq("order_id", order.id)
    .eq("verified_auth_user_id", auth.userId)
    .order("created_at", { ascending: false });
  if (feedbackError) return fail("Không thể tải ý kiến đã gửi.", 500);
  const response = ok({ canSubmit: canReceiveFeedback(statusCode), feedback: data ?? [] });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

/** POST /api/orders/:id/feedback — người gửi/người nhận gửi ý kiến cho đơn đã giao. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.CUSTOMER) return fail("Chỉ khách hàng mới được gửi ý kiến", 403);

  const body: unknown = await request.json().catch(() => null);
  const parsed = customerFeedbackSchema.safeParse(body);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu ý kiến không hợp lệ.");
  const parsedId = z.string().uuid().safeParse((await params).id);
  if (!parsedId.success) return fail("Mã đơn hàng không hợp lệ.", 400);

  const { db, order, statusCode, error } = await loadOrderForFeedback(parsedId.data.toLowerCase());
  if (error) return fail("Không thể tải đơn hàng.", 500);
  if (!order) return fail("Order not found", 404);
  const authorRole = feedbackAuthorRole(order, auth.userId);
  if (!authorRole) return fail("Bạn không có liên quan tới đơn hàng này", 403);
  if (!canReceiveFeedback(statusCode)) return fail("Chỉ có thể gửi ý kiến sau khi đơn hàng được giao thành công", 409);

  const { data, error: insertError } = await db.from("order_feedback")
    .insert({
      order_id: order.id,
      kind: parsed.data.kind,
      rating: parsed.data.rating,
      category: parsed.data.category,
      message: parsed.data.message,
      author_role: authorRole,
      verified_auth_user_id: auth.userId,
    })
    .select("id, kind, rating, category, message, author_role, created_at")
    .single();
  if (insertError?.code === "23505") return fail("Bạn đã gửi ý kiến loại này cho đơn hàng.", 409);
  if (insertError || !data) {
    console.error("Saving order feedback failed", { orderId: order.id, error: insertError });
    return fail("Chưa lưu được ý kiến. Vui lòng thử lại sau.", 500);
  }
  return ok(data, 201);
}
