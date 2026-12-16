// API /api/admin/feedback: Danh sách đánh giá và khiếu nại của khách.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Kiểm tra tham số lọc trên URL. */
const querySchema = z.object({
  rating: z.coerce.number().int().min(1).max(5).optional(),
  kind: z.enum(["REVIEW", "COMPLAINT"]).optional(),
  tracking: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
});
/** Số dòng mỗi trang. */
const PAGE_SIZE = 20;

/** GET /api/admin/feedback — danh sách ý kiến của tất cả đơn, lọc theo số sao, loại, mã đơn. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const raw = Object.fromEntries(
    Array.from(request.nextUrl.searchParams.entries()).filter(([, value]) => value !== ""),
  );
  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) return fail("Bộ lọc không hợp lệ.");
  const { rating, kind, tracking, page } = parsed.data;

  const db = getSupabaseServiceClient();
  let orderIds: string[] | null = null;
  if (tracking) {
    const { data, error } = await db.from("orders").select("id")
      .ilike("tracking_code", `%${tracking.replace(/[%_,()]/g, "")}%`).limit(200);
    if (error) return fail("Không thể tìm đơn hàng.", 500);
    orderIds = (data ?? []).map((row) => row.id);
    if (orderIds.length === 0) return ok({ items: [], total: 0, page, pageSize: PAGE_SIZE });
  }

  let query = db.from("order_feedback")
    .select("id, order_id, kind, rating, category, message, author_role, created_at, orders(tracking_code)", { count: "exact" })
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (rating) query = query.eq("rating", rating);
  if (kind) query = query.eq("kind", kind);
  if (orderIds) query = query.in("order_id", orderIds);

  const { data, error, count } = await query;
  if (error) {
    console.error("Listing order feedback failed", error);
    return fail("Không thể tải danh sách ý kiến.", 500);
  }
  const response = ok({ items: data ?? [], total: count ?? 0, page, pageSize: PAGE_SIZE });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
