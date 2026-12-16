// API /api/admin/data-corrections/targets: Các bản ghi có thể điều chỉnh của một đơn.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";
import { checkOrderViewAccess } from "@/lib/order-access";
import { relationValue } from "@/lib/order-ui";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** GET /api/admin/data-corrections/targets?trackingCode=... — các bản ghi của một đơn có thể điều chỉnh, kèm giá trị hiện tại. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
  const trackingCode = request.nextUrl.searchParams.get("trackingCode")?.trim().toUpperCase() ?? "";
  if (trackingCode.length < 4 || trackingCode.length > 40) return fail("Mã vận đơn không hợp lệ", 400);

  const db = looseDb();
  const { data: order, error } = await db.from("orders")
    .select("id, tracking_code, cod_amount, total_fee, order_statuses(code, name)")
    .eq("tracking_code", trackingCode).maybeSingle();
  if (error) return fail(error.message, 500);
  if (!order) return fail("Không tìm thấy đơn hàng.", 404);
  const access = await checkOrderViewAccess(getSupabaseServiceClient(), auth, order.id);
  if (!access.allowed) return fail(access.error, access.status);

  const [delivery, warehouse, cod] = await Promise.all([
    db.from("delivery_events").select("id, event_time, note, order_statuses!delivery_events_status_id_fkey(code, name)").eq("order_id", order.id).order("event_time"),
    db.from("warehouse_events").select("id, event_type, event_time, note, package_condition, actual_weight_kg, warehouses!warehouse_events_warehouse_id_fkey(name)").eq("order_id", order.id).order("event_time"),
    db.from("cod_transactions").select("id, amount, status").eq("order_id", order.id),
  ]);
  for (const result of [delivery, warehouse, cod]) if (result.error) return fail(result.error.message, 500);

  const status = relationValue(order.order_statuses);
  return ok({
    order: { id: order.id, trackingCode: order.tracking_code, statusCode: status?.code ?? null, codAmount: Number(order.cod_amount), totalFee: Number(order.total_fee) },
    deliveryEvents: (delivery.data ?? []).map((row) => ({ id: row.id, eventTime: row.event_time, note: row.note, statusName: relationValue(row.order_statuses)?.name ?? null })),
    warehouseEvents: (warehouse.data ?? []).map((row) => ({
      id: row.id, eventType: row.event_type, eventTime: row.event_time, note: row.note, packageCondition: row.package_condition,
      actualWeightKg: row.actual_weight_kg === null ? null : Number(row.actual_weight_kg), warehouseName: relationValue(row.warehouses)?.name ?? null,
    })),
    codTransactions: (cod.data ?? []).map((row) => ({ id: row.id, amount: Number(row.amount), status: row.status })),
  });
}
