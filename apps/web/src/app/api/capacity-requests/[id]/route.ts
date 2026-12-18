// API /api/capacity-requests/[id]: Duyệt, từ chối (bắt buộc lý do) hoặc hủy yêu cầu thêm đơn.

import { after, type NextRequest } from "next/server";
import { autoAssignQuietly } from "@/lib/auto-assign";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import { capacityCeilingError, MIN_CAPACITY_REJECT_NOTE } from "@/lib/capacity-request-rules";
import { canReviewShipper, loadShipperPlace, notifyUsers } from "@/lib/capacity-requests";
import { looseDb } from "@/lib/correction-service";
import { loadShipperCapacities } from "@/lib/shipper-capacity";

interface RouteParams { params: Promise<{ id: string }> }

const actionSchema = z.object({
  action: z.enum(["approve", "reject", "cancel"]),
  note: z.string().trim().max(500).optional(),
});

/** PATCH — người duyệt chấp nhận hoặc từ chối; shipper tự hủy yêu cầu còn đang chờ. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  after(() => autoAssignQuietly(getAuthFromRequest(request)?.userId));
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  const parsedId = z.string().uuid().safeParse((await params).id);
  if (!parsedId.success) return fail("Mã yêu cầu không hợp lệ.", 400);
  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Dữ liệu không hợp lệ.", 400);
  const { action, note } = parsed.data;

  const db = looseDb();
  const { data: current, error: loadError } = await db.from("shipper_capacity_requests")
    .select("id, shipper_id, work_date, extra_orders, status").eq("id", parsedId.data).maybeSingle();
  if (loadError) {
    console.error("Loading capacity request failed", loadError.message);
    return fail("Không thể đọc yêu cầu.", 500);
  }
  if (!current) return fail("Không tìm thấy yêu cầu.", 404);
  const row = current as { id: string; shipper_id: string; work_date: string; extra_orders: number; status: string };

  const place = await loadShipperPlace(row.shipper_id);
  if (!place) return fail("Không tìm thấy shipper của yêu cầu.", 404);

  if (action === "cancel") {
    if (auth.roleCode !== RoleCode.DELIVERY_STAFF || auth.userId !== row.shipper_id) return fail("Chỉ shipper gửi yêu cầu được hủy.", 403);
  } else {
    if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
    if (!await canReviewShipper(auth, place)) return fail("Shipper này không thuộc phạm vi bạn phụ trách.", 403);
    if (action === "reject" && (note?.length ?? 0) < MIN_CAPACITY_REJECT_NOTE) {
      return fail(`Cần nêu lý do từ chối (tối thiểu ${MIN_CAPACITY_REJECT_NOTE} ký tự).`, 400);
    }
  }

  if (action === "approve") {
    // Kiểm tra lại trần khi duyệt, vì giới hạn gốc hoặc các yêu cầu khác trong ngày có thể đã đổi.
    const capacity = (await loadShipperCapacities([row.shipper_id])).get(row.shipper_id);
    const { data: approved } = await db.from("shipper_capacity_requests")
      .select("extra_orders").eq("shipper_id", row.shipper_id).eq("work_date", row.work_date).eq("status", "APPROVED");
    const approvedExtra = ((approved ?? []) as Array<{ extra_orders: number }>).reduce((sum, item) => sum + item.extra_orders, 0);
    const ceilingError = capacity ? capacityCeilingError(capacity.baseLimit, approvedExtra, row.extra_orders) : null;
    if (ceilingError) return fail(ceilingError, 409);
  }

  const now = new Date().toISOString();
  const changes = action === "cancel"
    ? { status: "CANCELLED" }
    : { status: action === "approve" ? "APPROVED" : "REJECTED", reviewed_by: auth.userId, reviewed_at: now, review_note: note || null };
  // Chỉ đổi khi yêu cầu còn đang chờ, tránh hai người xử lý cùng lúc.
  const { data: moved, error: moveError } = await db.from("shipper_capacity_requests")
    .update(changes).eq("id", row.id).eq("status", "PENDING").select("id").maybeSingle();
  if (moveError) {
    console.error("Updating capacity request failed", { id: row.id, action, message: moveError.message });
    return fail("Không cập nhật được yêu cầu.", 500);
  }
  if (!moved) return fail("Yêu cầu vừa được xử lý. Hãy làm mới trang.", 409);

  if (action !== "cancel") {
    await notifyUsers(
      [row.shipper_id],
      action === "approve" ? "Yêu cầu thêm đơn đã được duyệt" : "Yêu cầu thêm đơn bị từ chối",
      action === "approve"
        ? `Bạn được thêm ${row.extra_orders} đơn cho ngày ${row.work_date}.${note ? ` Ghi chú: ${note}` : ""}`
        : `Yêu cầu thêm ${row.extra_orders} đơn ngày ${row.work_date} bị từ chối. Lý do: ${note}`,
    );
  }
  await writeAuditLog({
    userId: auth.userId, action: `CAPACITY_REQUEST_${action.toUpperCase()}`, entityType: "shipper_capacity_requests", entityId: row.id,
    oldData: { status: row.status }, newData: { status: changes.status, extra_orders: row.extra_orders, work_date: row.work_date, note: note ?? null }, request,
  });
  return ok({ updated: true });
}
