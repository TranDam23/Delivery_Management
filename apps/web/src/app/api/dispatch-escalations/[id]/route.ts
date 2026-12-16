// API /api/dispatch-escalations/[id]: Cập nhật xử lý một cảnh báo điều phối.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";
import { MIN_ESCALATION_NOTE } from "@/lib/dispatch-escalations";
import { checkOrderViewAccess } from "@/lib/order-access";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Kiểm tra dữ liệu gửi lên. */
const bodySchema = z.object({
  action: z.enum(["report", "resolve"]),
  note: z.string().trim().min(MIN_ESCALATION_NOTE, `Ghi chú xử lý tối thiểu ${MIN_ESCALATION_NOTE} ký tự.`).max(1000),
});

/**
 * PATCH /api/dispatch-escalations/:id
 *  - report: điều phối viên (đúng phạm vi) báo đã xử lý; cảnh báo đỏ vẫn giữ nguyên.
 *  - resolve: Admin đóng hồ sơ.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!z.string().uuid().safeParse(id).success) return fail("Mã hồ sơ không hợp lệ", 400);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ", 400);
  const { action, note } = parsed.data;
  if (action === "resolve" && auth.roleCode !== RoleCode.ADMIN) return fail("Chỉ Admin được đóng cảnh báo", 403);
  if (action === "report" && auth.roleCode !== RoleCode.DISPATCHER) return fail("Chỉ điều phối viên phụ trách được báo đã xử lý", 403);

  const db = looseDb();
  const { data: escalation, error: readError } = await db.from("dispatch_escalations").select("id, order_id").eq("id", id).maybeSingle();
  if (readError) return fail(readError.message, 500);
  if (!escalation) return fail("Không tìm thấy hồ sơ cảnh báo.", 404);
  if (action === "report") {
    const access = await checkOrderViewAccess(getSupabaseServiceClient(), auth, escalation.order_id);
    if (!access.allowed) return fail(access.error, access.status);
  }

  const { error } = await db.rpc(action === "report" ? "report_dispatch_escalation" : "resolve_dispatch_escalation", { p_id: id, p_actor: auth.userId, p_note: note });
  if (error) {
    if (error.message.includes("ESCALATION_NOT_OPEN")) return fail("Hồ sơ cảnh báo đã được đóng.", 409);
    console.error("Updating dispatch escalation failed", { action, code: error.code, message: error.message });
    return fail("Không cập nhật được hồ sơ cảnh báo.", 500);
  }
  await writeAuditLog({ userId: auth.userId, action: action === "report" ? "DISPATCH_WARNING_REPORTED" : "DISPATCH_WARNING_RESOLVED", entityType: "order", entityId: escalation.order_id, newData: { note }, request });
  return ok({ id, action });
}
