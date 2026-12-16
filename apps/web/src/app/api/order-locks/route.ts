// API /api/order-locks: Danh sách đơn quá hạn.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";
import { isMailConfigured } from "@/lib/mailer";
import { getVisibleOrderIds } from "@/lib/order-access";
import { relationValue, statusLabel } from "@/lib/order-ui";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Số dòng mỗi trang. */
const PAGE_SIZE = 20;

/** GET /api/order-locks?view=locked|waiting|history — đơn quá hạn giao (Admin: tất cả; điều phối viên: đơn trong phạm vi). */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
  const view = request.nextUrl.searchParams.get("view") ?? "locked";
  if (!["locked", "waiting", "history"].includes(view)) return fail("Bộ lọc không hợp lệ", 400);
  const page = Math.max(1, Math.min(10000, Number(request.nextUrl.searchParams.get("page")) || 1));

  const visible = await getVisibleOrderIds(getSupabaseServiceClient(), auth);
  if (visible.error) return fail(visible.error, visible.status && visible.status < 500 ? visible.status : 500);
  const mailConfigured = isMailConfigured();
  if (visible.ids !== null && visible.ids.length === 0) return ok({ items: [], total: 0, page, pageSize: PAGE_SIZE, mailConfigured });

  let query = looseDb().from("order_overdue_cases")
    .select(`id, order_id, due_at, detected_at, notice_status, notice_attempts, notice_sent_at, notice_recipients, lock_due_at, locked_at, lock_email_status, unlocked_at, unlock_note, new_due_at, closed_at,
      orders(tracking_code, order_statuses(code, name)), unlocker:users!order_overdue_cases_unlocked_by_fkey(full_name)`, { count: "exact" })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (view === "locked") query = query.not("locked_at", "is", null).is("unlocked_at", null).is("closed_at", null).order("locked_at", { ascending: false });
  else if (view === "waiting") query = query.is("locked_at", null).is("unlocked_at", null).is("closed_at", null).order("due_at", { ascending: true });
  else query = query.or("unlocked_at.not.is.null,closed_at.not.is.null").order("detected_at", { ascending: false });
  if (visible.ids !== null) query = query.in("order_id", visible.ids);
  const { data, error, count } = await query;
  if (error) return fail(error.message, 500);

  /** Danh sách đã đổi sang dạng trả cho giao diện. */
  const items = (data ?? []).map((row) => {
    const order = relationValue(row.orders) as { tracking_code: string; order_statuses: { code: string; name: string } | { code: string; name: string }[] | null } | null;
    return {
      id: row.id, orderId: row.order_id, trackingCode: order?.tracking_code ?? "—", orderStatusName: statusLabel(order?.order_statuses ?? null),
      dueAt: row.due_at, detectedAt: row.detected_at, noticeStatus: row.notice_status, noticeAttempts: row.notice_attempts, noticeSentAt: row.notice_sent_at, noticeRecipients: row.notice_recipients,
      lockDueAt: row.lock_due_at, lockedAt: row.locked_at, lockEmailStatus: row.lock_email_status,
      unlockedAt: row.unlocked_at, unlockedByName: (relationValue(row.unlocker) as { full_name: string } | null)?.full_name ?? null, unlockNote: row.unlock_note, newDueAt: row.new_due_at, closedAt: row.closed_at,
    };
  });
  return ok({ items, total: count ?? 0, page, pageSize: PAGE_SIZE, mailConfigured });
}
