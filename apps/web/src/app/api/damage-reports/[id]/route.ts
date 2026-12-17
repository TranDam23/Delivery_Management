// API /api/damage-reports/[id]: Điều phối viên/Admin kết luận trách nhiệm (xác nhận lỗi hoặc miễn trách).

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";
import { MIN_FAULT_NOTE } from "@/lib/damage-rules";
import { checkOrderViewAccess } from "@/lib/order-access";
import { notifyReturn } from "@/lib/return-service";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

interface RouteParams { params: Promise<{ id: string }> }

const bodySchema = z.object({
  fault: z.enum(["CONFIRMED", "CLEARED"]),
  note: z.string().trim().min(MIN_FAULT_NOTE, `Cần ghi chú kết luận (tối thiểu ${MIN_FAULT_NOTE} ký tự)`).max(1000),
});

/** PATCH — kết luận trách nhiệm; chỉ làm được khi báo cáo còn chờ kết luận. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);
  const parsedId = z.string().uuid().safeParse((await params).id);
  if (!parsedId.success) return fail("Mã báo cáo không hợp lệ.", 400);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", 400);

  const db = looseDb();
  const { data: report, error: loadError } = await db.from("damage_reports")
    .select("id, order_id, responsible_user_id, fault_status, orders!damage_reports_order_id_fkey(tracking_code)").eq("id", parsedId.data).maybeSingle();
  if (loadError) {
    console.error("Loading damage report failed", loadError.message);
    return fail("Không thể đọc báo cáo.", 500);
  }
  if (!report) return fail("Không tìm thấy báo cáo hư hỏng.", 404);
  const row = report as unknown as { id: string; order_id: string; responsible_user_id: string | null; fault_status: string; orders: { tracking_code: string } | Array<{ tracking_code: string }> | null };

  const access = await checkOrderViewAccess(getSupabaseServiceClient(), auth, row.order_id);
  if (!access.allowed) return fail(access.error, access.status);

  const { data: moved, error: moveError } = await db.from("damage_reports")
    .update({ fault_status: parsed.data.fault, fault_note: parsed.data.note, fault_decided_by: auth.userId, fault_decided_at: new Date().toISOString() })
    .eq("id", row.id).eq("fault_status", "PENDING").select("id").maybeSingle();
  if (moveError) {
    console.error("Concluding damage report failed", { id: row.id, message: moveError.message });
    return fail("Không lưu được kết luận.", 500);
  }
  if (!moved) return fail("Báo cáo đã được kết luận. Hãy làm mới trang.", 409);

  const tracking = (Array.isArray(row.orders) ? row.orders[0] : row.orders)?.tracking_code ?? "";
  if (row.responsible_user_id) {
    await notifyReturn({
      orderId: row.order_id, userIds: [row.responsible_user_id],
      title: parsed.data.fault === "CONFIRMED" ? "Đã xác nhận lỗi hàng hư hỏng" : "Đã miễn trách hàng hư hỏng",
      message: `Đơn ${tracking}: ${parsed.data.note}`,
    });
  }
  await writeAuditLog({
    userId: auth.userId, action: `DAMAGE_FAULT_${parsed.data.fault}`, entityType: "damage_reports", entityId: row.id,
    oldData: { fault_status: row.fault_status }, newData: { fault_status: parsed.data.fault, note: parsed.data.note, responsibleUserId: row.responsible_user_id }, request,
  });
  return ok({ updated: true });
}
