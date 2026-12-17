// API /api/capacity-requests: Shipper đăng ký thêm lượng đơn trong ngày; điều phối viên/Admin xem danh sách.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import {
  capacityCeilingError, MAX_EXTRA_ORDERS, MIN_CAPACITY_REASON, vietnamDateString, workDateError,
} from "@/lib/capacity-request-rules";
import { loadShipperPlace, notifyReviewers, scopeAllowsShipper, toShipperPlace, SHIPPER_PLACE_SELECT } from "@/lib/capacity-requests";
import { looseDb } from "@/lib/correction-service";
import { getUserOperationalScope } from "@/lib/dispatcher-scope";
import { relationValue } from "@/lib/order-ui";
import { loadShipperCapacities } from "@/lib/shipper-capacity";

const createSchema = z.object({
  extra_orders: z.number().int().min(1, "Cần xin thêm ít nhất 1 đơn").max(MAX_EXTRA_ORDERS, `Mỗi lần xin thêm tối đa ${MAX_EXTRA_ORDERS} đơn`),
  work_date: z.string().optional(),
  reason: z.string().trim().min(MIN_CAPACITY_REASON, `Lý do tối thiểu ${MIN_CAPACITY_REASON} ký tự`).max(500),
});

const REQUEST_COLUMNS = "id, shipper_id, work_date, extra_orders, reason, status, requested_at, reviewed_at, review_note";

/** GET — shipper xem yêu cầu và hạn mức của mình; Admin/điều phối viên xem danh sách trong phạm vi. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  const db = looseDb();

  if (auth.roleCode === RoleCode.DELIVERY_STAFF) {
    const [{ data, error }, capacity] = await Promise.all([
      db.from("shipper_capacity_requests").select(`${REQUEST_COLUMNS}, reviewer:users!shipper_capacity_requests_reviewed_by_fkey(full_name)`)
        .eq("shipper_id", auth.userId).order("requested_at", { ascending: false }).limit(20),
      loadShipperCapacities([auth.userId]),
    ]);
    if (error) {
      console.error("Listing own capacity requests failed", error.message);
      return fail("Không thể tải yêu cầu thêm đơn.", 500);
    }
    const mine = capacity.get(auth.userId);
    return ok({
      capacity: mine ? { base_limit: mine.baseLimit, extra_today: mine.extraToday, daily_limit: mine.dailyLimit, assigned_today: mine.assignedToday } : null,
      requests: data ?? [],
    });
  }

  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
  const status = request.nextUrl.searchParams.get("status");
  let query = db.from("shipper_capacity_requests")
    .select(`${REQUEST_COLUMNS}, shipper:users!shipper_capacity_requests_shipper_id_fkey(${SHIPPER_PLACE_SELECT}, phone)`)
    .order("requested_at", { ascending: false }).limit(100);
  if (status && ["PENDING", "APPROVED", "REJECTED", "CANCELLED"].includes(status)) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) {
    console.error("Listing capacity requests failed", error.message);
    return fail("Không thể tải danh sách yêu cầu thêm đơn.", 500);
  }

  let rows = (data ?? []) as Array<Record<string, unknown> & { shipper_id: string; shipper: unknown }>;
  if (auth.roleCode === RoleCode.DISPATCHER) {
    const scope = await getUserOperationalScope(auth);
    if (scope.error) return fail("Không xác định được phạm vi phụ trách.", 500);
    rows = rows.filter((row) => {
      const shipper = relationValue(row.shipper as Parameters<typeof toShipperPlace>[0] | Array<Parameters<typeof toShipperPlace>[0]> | null);
      return shipper ? scopeAllowsShipper(scope, toShipperPlace(shipper)) : false;
    });
  }
  const capacities = await loadShipperCapacities([...new Set(rows.map((row) => row.shipper_id))]);
  return ok(rows.map((row) => {
    const shipper = relationValue(row.shipper as { full_name: string; phone: string | null } | Array<{ full_name: string; phone: string | null }> | null);
    const capacity = capacities.get(row.shipper_id);
    return {
      ...row,
      shipper: shipper ? { full_name: shipper.full_name, phone: shipper.phone } : null,
      // Tình hình hôm nay của shipper để người duyệt cân nhắc.
      capacity_today: capacity ? { base_limit: capacity.baseLimit, extra_today: capacity.extraToday, assigned_today: capacity.assignedToday } : null,
    };
  }));
}

/** POST — shipper đăng ký thêm lượng đơn cho một ngày. */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.DELIVERY_STAFF) return fail("Chỉ nhân viên giao hàng được đăng ký thêm đơn.", 403);
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", 400);

  const workDate = parsed.data.work_date ?? vietnamDateString();
  const dateError = workDateError(workDate);
  if (dateError) return fail(dateError, 400);

  const db = looseDb();
  const capacity = (await loadShipperCapacities([auth.userId])).get(auth.userId);
  if (!capacity) return fail("Không đọc được hạn mức hiện tại.", 500);
  // Số đơn đã được duyệt thêm cho đúng ngày xin (có thể là ngày sau, khác với hôm nay).
  const { data: approved, error: approvedError } = await db.from("shipper_capacity_requests")
    .select("extra_orders").eq("shipper_id", auth.userId).eq("work_date", workDate).eq("status", "APPROVED");
  if (approvedError) {
    console.error("Reading approved capacity failed", approvedError.message);
    return fail("Không thể kiểm tra hạn mức.", 500);
  }
  const approvedExtra = ((approved ?? []) as Array<{ extra_orders: number }>).reduce((sum, row) => sum + row.extra_orders, 0);
  const ceilingError = capacityCeilingError(capacity.baseLimit, approvedExtra, parsed.data.extra_orders);
  if (ceilingError) return fail(ceilingError, 400);

  const { data: created, error } = await db.from("shipper_capacity_requests")
    .insert({ shipper_id: auth.userId, work_date: workDate, extra_orders: parsed.data.extra_orders, reason: parsed.data.reason })
    .select("id").single();
  if (error || !created) {
    if (error?.code === "23505") return fail("Bạn đã có yêu cầu đang chờ duyệt cho ngày này.", 409);
    console.error("Creating capacity request failed", error?.message);
    return fail("Không gửi được yêu cầu thêm đơn.", 500);
  }

  const place = await loadShipperPlace(auth.userId);
  if (place) {
    await notifyReviewers(
      place, "Shipper xin thêm đơn",
      `${place.full_name} xin thêm ${parsed.data.extra_orders} đơn cho ngày ${workDate}. Lý do: ${parsed.data.reason}`,
    );
  }
  await writeAuditLog({
    userId: auth.userId, action: "CAPACITY_REQUEST_CREATED", entityType: "shipper_capacity_requests", entityId: created.id,
    newData: { work_date: workDate, extra_orders: parsed.data.extra_orders, reason: parsed.data.reason }, request,
  });
  return ok({ id: created.id }, 201);
}
