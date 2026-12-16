// API /api/return-requests: Danh sách yêu cầu trả hàng cho Admin và điều phối viên.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { looseDb } from "@/lib/correction-service";
import { checkOrderViewAccess } from "@/lib/order-access";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
  const { data, error } = await looseDb().from("return_requests")
    .select("id, order_id, status, reason_code, requested_at, cod_action, cod_refunded_at, orders!return_requests_order_id_fkey(tracking_code)")
    .order("requested_at", { ascending: false }).limit(100);
  if (error) {
    console.error("Listing return requests failed", error.message);
    return fail("Không thể tải danh sách yêu cầu trả hàng.", 500);
  }
  const rows = (data ?? []) as Array<{ order_id: string }>;
  if (auth.roleCode === RoleCode.ADMIN) return ok(rows);
  // Điều phối viên chỉ thấy đơn thuộc kho/tỉnh mình phụ trách.
  const db = getSupabaseServiceClient();
  const allowed = await Promise.all(rows.map((row) => checkOrderViewAccess(db, auth, row.order_id)));
  return ok(rows.filter((_, index) => allowed[index]?.allowed));
}
