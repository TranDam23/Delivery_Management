// API /api/admin/data-corrections: Danh sách yêu cầu điều chỉnh.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { isFailure, looseDb, requestCorrection } from "@/lib/correction-service";
import { correctionRequestSchema, type CorrectionItem } from "@/lib/data-corrections";
import { relationValue } from "@/lib/order-ui";

/** Số dòng mỗi trang. */
const PAGE_SIZE = 20;
/** Các giá trị lọc trạng thái hợp lệ. */
const STATUSES = ["pending", "applied", "rejected", "all"];

/** GET /api/admin/data-corrections — Admin xem mọi yêu cầu điều chỉnh; điều phối viên chỉ xem yêu cầu của mình. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
  const page = Math.max(1, Math.min(10000, Number(request.nextUrl.searchParams.get("page")) || 1));
  const status = request.nextUrl.searchParams.get("status") ?? "pending";
  if (!STATUSES.includes(status)) return fail("Trạng thái không hợp lệ", 400);

  let query = looseDb().from("data_corrections")
    .select(`id, order_id, target_table, target_id, field_changes, old_values, new_values, reason_category, reason_note, status, requested_by, requested_at,
      requires_second_approval, reviewed_at, review_note, single_admin_override, applied_at,
      orders(tracking_code), requester:users!data_corrections_requested_by_fkey(full_name), reviewer:users!data_corrections_reviewed_by_fkey(full_name)`, { count: "exact" })
    .order("requested_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (status !== "all") query = query.eq("status", status);
  if (auth.roleCode === RoleCode.DISPATCHER) query = query.eq("requested_by", auth.userId);
  const { data, error, count } = await query;
  if (error) return fail(error.message, 500);

  /** Danh sách đã đổi sang dạng trả cho giao diện. */
  const items: CorrectionItem[] = (data ?? []).map((row) => ({
    id: row.id,
    orderId: row.order_id,
    trackingCode: relationValue(row.orders)?.tracking_code ?? "—",
    targetTable: row.target_table,
    targetId: row.target_id,
    fieldChanges: row.field_changes,
    oldValues: row.old_values,
    newValues: row.new_values,
    category: row.reason_category,
    reason: row.reason_note,
    status: row.status,
    requestedBy: row.requested_by,
    requestedByName: relationValue(row.requester)?.full_name ?? "—",
    requestedAt: row.requested_at,
    requiresSecondApproval: row.requires_second_approval,
    reviewedByName: relationValue(row.reviewer)?.full_name ?? null,
    reviewedAt: row.reviewed_at,
    reviewNote: row.review_note,
    singleAdminOverride: row.single_admin_override,
    appliedAt: row.applied_at,
  }));
  return ok({ items, total: count ?? 0, page, pageSize: PAGE_SIZE, currentUserId: auth.userId });
}

/** POST /api/admin/data-corrections — tạo yêu cầu điều chỉnh dữ liệu (kèm lý do); Admin việc nhẹ được áp dụng ngay. */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
  const parsed = correctionRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ", 400);
  const result = await requestCorrection(auth, {
    orderId: parsed.data.orderId, targetTable: parsed.data.targetTable, targetId: parsed.data.targetId,
    changes: parsed.data.changes, category: parsed.data.category, reason: parsed.data.reason,
  }, request);
  if (isFailure(result)) return fail(result.error, result.status);
  return ok(result, 201);
}
