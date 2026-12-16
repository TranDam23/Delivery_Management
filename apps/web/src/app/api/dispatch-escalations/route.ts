// API /api/dispatch-escalations: Danh sách cảnh báo điều phối.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";
import { DEFAULT_WARNING_LIMIT, type EscalationBadge, type EscalationItem, type EscalationStatus } from "@/lib/dispatch-escalations";
import { getVisibleOrderIds } from "@/lib/order-access";
import { relationValue, statusLabel } from "@/lib/order-ui";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Số dòng mỗi trang. */
const PAGE_SIZE = 20;
/** Các kiểu xem và trạng thái tương ứng. */
const VIEWS: Record<string, EscalationStatus[]> = {
  red: ["red"],
  active: ["warned", "reported", "red"],
  watching: ["warned", "reported"],
  resolved: ["resolved"],
};

/** Đọc số lần cảnh báo tối đa. */
async function warningLimit(): Promise<number> {
  const { data } = await looseDb().from("system_settings").select("value").eq("key", "DISPATCH_WARNING_LIMIT").maybeSingle();
  const value = Number(data?.value);
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_WARNING_LIMIT;
}

/**
 * GET /api/dispatch-escalations
 *  - ?orderIds=a,b,c : hồ sơ đang mở của các đơn đó (dùng cho thẻ Gợi ý AI).
 *  - ?view=red|watching|active|resolved&page= : danh sách (Admin: toàn hệ thống; điều phối viên: đơn trong phạm vi).
 */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
  const db = looseDb();

  const closed = await db.rpc("close_finished_dispatch_escalations");
  if (closed.error) console.error("Closing finished escalations failed", closed.error.message);

  const visible = await getVisibleOrderIds(getSupabaseServiceClient(), auth);
  if (visible.error) return fail(visible.error, visible.status && visible.status < 500 ? visible.status : 500);
  const limit = await warningLimit();

  const orderIdsParam = request.nextUrl.searchParams.get("orderIds");
  if (orderIdsParam !== null) {
    const requested = orderIdsParam.split(",").map((id) => id.trim()).filter((id) => z.string().uuid().safeParse(id).success).slice(0, 100);
    const allowed = visible.ids === null ? requested : requested.filter((id) => visible.ids!.includes(id));
    const badges: Record<string, EscalationBadge> = {};
    if (allowed.length > 0) {
      const { data, error } = await db.from("dispatch_escalations").select("id, order_id, status, warn_count, last_warned_at").in("order_id", allowed).neq("status", "resolved");
      if (error) return fail(error.message, 500);
      for (const row of data ?? []) badges[row.order_id] = { id: row.id, status: row.status, warnCount: row.warn_count, lastWarnedAt: row.last_warned_at };
    }
    return ok({ badges, limit });
  }

  const view = request.nextUrl.searchParams.get("view") ?? "active";
  const statuses = VIEWS[view];
  if (!statuses) return fail("Bộ lọc không hợp lệ", 400);
  const page = Math.max(1, Math.min(10000, Number(request.nextUrl.searchParams.get("page")) || 1));
  if (visible.ids !== null && visible.ids.length === 0) return ok({ items: [], total: 0, page, pageSize: PAGE_SIZE, limit });

  let query = db.from("dispatch_escalations")
    .select(`id, order_id, status, warn_count, first_warned_at, last_warned_at, red_at, reported_at, report_note, resolved_at, resolve_note, auto_resolved,
      orders(tracking_code, order_statuses(code, name)),
      reporter:users!dispatch_escalations_reported_by_fkey(full_name), resolver:users!dispatch_escalations_resolved_by_fkey(full_name)`, { count: "exact" })
    .in("status", statuses)
    .order(view === "resolved" ? "resolved_at" : "last_warned_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (visible.ids !== null) query = query.in("order_id", visible.ids);
  const { data, error, count } = await query;
  if (error) return fail(error.message, 500);

  /** Danh sách đã đổi sang dạng trả cho giao diện. */
  const items: EscalationItem[] = (data ?? []).map((row) => {
    const order = relationValue(row.orders) as { tracking_code: string; order_statuses: { code: string; name: string } | { code: string; name: string }[] | null } | null;
    return {
      id: row.id,
      orderId: row.order_id,
      trackingCode: order?.tracking_code ?? "—",
      orderStatusName: statusLabel(order?.order_statuses ?? null),
      status: row.status,
      warnCount: row.warn_count,
      firstWarnedAt: row.first_warned_at,
      lastWarnedAt: row.last_warned_at,
      redAt: row.red_at,
      reportedByName: relationValue(row.reporter)?.full_name ?? null,
      reportedAt: row.reported_at,
      reportNote: row.report_note,
      resolvedByName: relationValue(row.resolver)?.full_name ?? null,
      resolvedAt: row.resolved_at,
      resolveNote: row.resolve_note,
      autoResolved: row.auto_resolved,
    };
  });
  return ok({ items, total: count ?? 0, page, pageSize: PAGE_SIZE, limit });
}

/** Kiểm tra dữ liệu gửi cảnh báo. */
const warnSchema = z.object({ orderId: z.string().uuid(), note: z.string().trim().max(500).optional() });

/** POST /api/dispatch-escalations — Admin bấm cảnh báo điều phối viên cho một đơn; mỗi lần bấm đếm một lần. */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Chỉ Admin được gửi cảnh báo cho điều phối viên", 403);
  const parsed = warnSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Dữ liệu không hợp lệ", 400);

  const { data, error } = await looseDb().rpc("warn_dispatcher", { p_order: parsed.data.orderId, p_actor: auth.userId, p_note: parsed.data.note ?? "" });
  if (error) {
    if (error.message.includes("ESCALATION_ORDER_NOT_FOUND")) return fail("Không tìm thấy đơn hàng.", 404);
    if (error.message.includes("ESCALATION_ORDER_FINISHED")) return fail("Đơn đã kết thúc (giao xong, hoàn hoặc hủy), không cần cảnh báo.", 409);
    console.error("warn_dispatcher failed", { code: error.code, message: error.message });
    return fail("Không gửi được cảnh báo.", 500);
  }
  const result = data as { id: string; warn_count: number; limit: number; status: EscalationStatus; dispatchers: number };
  await writeAuditLog({ userId: auth.userId, action: "DISPATCH_WARNING_SENT", entityType: "order", entityId: parsed.data.orderId, newData: { warnCount: result.warn_count, status: result.status }, request });
  return ok({ id: result.id, warnCount: result.warn_count, limit: result.limit, status: result.status, dispatchers: result.dispatchers }, 201);
}
