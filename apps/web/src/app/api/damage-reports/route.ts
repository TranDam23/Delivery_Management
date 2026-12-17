// API /api/damage-reports: Danh sách báo cáo hàng hư hỏng và người chịu trách nhiệm.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";
import { checkOrderViewAccess } from "@/lib/order-access";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

const COLUMNS = `id, order_id, stage, reported_at, description, image_urls, responsible_user_id, responsible_role, responsible_note,
  return_approved_at, fault_status, fault_note, fault_decided_at, return_request_id,
  orders!damage_reports_order_id_fkey(tracking_code),
  responsible:users!damage_reports_responsible_user_id_fkey(full_name, phone),
  reporter:users!damage_reports_reported_by_fkey(full_name)`;

/** GET — Admin/điều phối viên xem trong phạm vi; shipper và nhân viên kho chỉ xem báo cáo ghi tên mình. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  const isStaff = auth.roleCode === RoleCode.ADMIN || auth.roleCode === RoleCode.DISPATCHER;
  const isResponsibleRole = auth.roleCode === RoleCode.DELIVERY_STAFF || auth.roleCode === RoleCode.WAREHOUSE_STAFF;
  if (!isStaff && !isResponsibleRole) return fail("Forbidden", 403);

  let query = looseDb().from("damage_reports").select(COLUMNS).order("reported_at", { ascending: false }).limit(100);
  if (isResponsibleRole) query = query.eq("responsible_user_id", auth.userId);
  const fault = request.nextUrl.searchParams.get("fault_status");
  if (fault && ["PENDING", "CONFIRMED", "CLEARED"].includes(fault)) query = query.eq("fault_status", fault);

  const { data, error } = await query;
  if (error) {
    console.error("Listing damage reports failed", error.message);
    return fail("Không thể tải danh sách báo cáo hư hỏng.", 500);
  }
  const rows = (data ?? []) as unknown as Array<{ order_id: string }>;
  if (auth.roleCode !== RoleCode.DISPATCHER) return ok(rows);
  // Điều phối viên chỉ thấy đơn thuộc kho/tỉnh mình phụ trách.
  const db = getSupabaseServiceClient();
  const allowed = await Promise.all(rows.map((row) => checkOrderViewAccess(db, auth, row.order_id)));
  return ok(rows.filter((_, index) => allowed[index]?.allowed));
}
