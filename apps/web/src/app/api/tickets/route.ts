import type { NextRequest } from "next/server";
import { RoleCode, isTicketStatus } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getAuthFromRequest } from "@/lib/auth";
import { ok, fail } from "@/lib/api-response";
import { ticketWarehouseScope } from "@/lib/ticket-access";

const PAGE_SIZE = 20;

/** GET /api/tickets?status=&page= — danh sách ticket khiếu nại cho điều phối viên (trong kho phụ trách) và admin. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);

  const params = request.nextUrl.searchParams;
  const status = params.get("status");
  if (status && !isTicketStatus(status)) return fail("Trạng thái ticket không hợp lệ.", 400);
  const requestedPage = Number(params.get("page") ?? "1");
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, 10000) : 1;

  const supabase = getSupabaseServiceClient();
  const scope = await ticketWarehouseScope(supabase, auth);
  if (scope.error) return fail(scope.error, scope.status);
  if (scope.warehouseIds !== null && scope.warehouseIds.length === 0) return ok({ items: [], total: 0, page, pageSize: PAGE_SIZE });

  let query = supabase.from("order_feedback")
    .select(`id, kind, source, status, message, response, created_at, handled_at, submitted_by,
      orders!inner(id, tracking_code, pickup_warehouse_id, delivery_warehouse_id)`, { count: "exact" })
    .eq("kind", "COMPLAINT")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (status) query = query.eq("status", status);
  if (scope.warehouseIds !== null) {
    const list = scope.warehouseIds.join(",");
    query = query.or(`pickup_warehouse_id.in.(${list}),delivery_warehouse_id.in.(${list})`, { referencedTable: "orders" });
  }

  const { data, error, count } = await query;
  if (error) {
    console.error("Listing tickets failed", { code: error.code, message: error.message });
    return fail("Không thể tải danh sách ticket.", 500);
  }
  const items = (data ?? []).map((row) => {
    const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    return {
      id: row.id,
      source: row.source,
      status: row.status,
      message: row.message,
      response: row.response,
      createdAt: row.created_at,
      handledAt: row.handled_at,
      order: order ? { id: order.id, trackingCode: order.tracking_code } : null,
    };
  });
  return ok({ items, total: count ?? items.length, page, pageSize: PAGE_SIZE });
}
