import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode, TICKET_MAX_PER_ORDER_PER_USER, TICKET_MESSAGE_MIN_LENGTH } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getAuthFromRequest } from "@/lib/auth";
import { ok, fail } from "@/lib/api-response";
import { checkOrderViewAccess } from "@/lib/order-access";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const createSchema = z.object({
  message: z.string().trim().min(TICKET_MESSAGE_MIN_LENGTH, `Nội dung cần ít nhất ${TICKET_MESSAGE_MIN_LENGTH} ký tự.`).max(2000),
}).strict();

/** GET /api/orders/:id/tickets — ticket do chính khách tạo trên đơn này (kèm trạng thái và phản hồi). */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.CUSTOMER) return fail("Forbidden", 403);
  const parsedId = z.string().uuid().safeParse((await params).id);
  if (!parsedId.success) return fail("Mã đơn hàng không hợp lệ.", 400);
  const orderId = parsedId.data.toLowerCase();

  const supabase = getSupabaseServiceClient();
  const access = await checkOrderViewAccess(supabase, auth, orderId);
  if (!access.allowed) return fail(access.error, access.status);

  const { data, error } = await supabase.from("order_feedback")
    .select("id, status, message, response, created_at, handled_at")
    .eq("order_id", orderId).eq("kind", "COMPLAINT").eq("submitted_by", auth.userId)
    .order("created_at", { ascending: false });
  if (error) return fail("Không thể tải ticket.", 500);
  return ok({ items: data ?? [] });
}

/** POST /api/orders/:id/tickets — người gửi hoặc người nhận có tài khoản mở ticket hỗ trợ/khiếu nại cho đơn của mình. */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.CUSTOMER) return fail("Forbidden", 403);
  const parsedId = z.string().uuid().safeParse((await params).id);
  if (!parsedId.success) return fail("Mã đơn hàng không hợp lệ.", 400);
  const orderId = parsedId.data.toLowerCase();
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", 400);

  const supabase = getSupabaseServiceClient();
  const access = await checkOrderViewAccess(supabase, auth, orderId);
  if (!access.allowed) return fail(access.error, access.status);

  const { count, error: countError } = await supabase.from("order_feedback")
    .select("id", { count: "exact", head: true })
    .eq("order_id", orderId).eq("kind", "COMPLAINT").eq("submitted_by", auth.userId);
  if (countError) return fail("Không thể kiểm tra số ticket đã gửi.", 500);
  if ((count ?? 0) >= TICKET_MAX_PER_ORDER_PER_USER) {
    return fail(`Mỗi đơn chỉ gửi tối đa ${TICKET_MAX_PER_ORDER_PER_USER} ticket. Hãy chờ bộ phận điều phối phản hồi.`, 429);
  }

  const { data: ticket, error } = await supabase.from("order_feedback")
    .insert({ order_id: orderId, kind: "COMPLAINT", source: "customer", submitted_by: auth.userId, message: parsed.data.message })
    .select("id")
    .single();
  if (error || !ticket) {
    console.error("Creating ticket failed", { orderId, code: error?.code, message: error?.message });
    return fail("Chưa gửi được ticket. Vui lòng thử lại sau.", 500);
  }
  return ok({ id: ticket.id, message: "Ticket đã được chuyển tới bộ phận điều phối để xử lý." }, 201);
}
