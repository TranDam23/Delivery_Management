// API /api/admin/integrity/incidents/[id]: Cập nhật trạng thái xử lý một sự cố toàn vẹn.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";

/** Kiểm tra dữ liệu gửi lên. */
const bodySchema = z.object({ note: z.string().trim().min(10, "Ghi nhận nguyên nhân tối thiểu 10 ký tự.").max(1000) });

/**
 * PATCH /api/admin/integrity/incidents/:id — Admin ghi nhận nguyên nhân và đóng sự cố. Bắt buộc có ghi chú.
 * Sự cố vẫn nằm trong sổ (trạng thái "đã tiếp nhận"); khi mọi sự cố của đơn đều đã tiếp nhận thì cảnh báo DATA_TAMPER mới được đóng.
 */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!id || !parsed.success) return fail(parsed.success ? "Dữ liệu không hợp lệ" : (parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ"), 400);

  const db = looseDb();
  const { data: incident, error: readError } = await db.from("data_integrity_incidents").select("id, order_id, status, finding_code").eq("id", id).maybeSingle();
  if (readError) return fail(readError.message, 500);
  if (!incident) return fail("Không tìm thấy sự cố.", 404);
  if (incident.status === "acknowledged") return fail("Sự cố đã được ghi nhận.", 409);

  const { error } = await db.from("data_integrity_incidents")
    .update({ status: "acknowledged", acknowledged_by: auth.userId, acknowledged_at: new Date().toISOString(), acknowledge_note: parsed.data.note })
    .eq("id", id);
  if (error) return fail(error.message, 500);

  const { count: stillOpen } = await db.from("data_integrity_incidents").select("id", { count: "exact", head: true })
    .eq("order_id", incident.order_id).in("status", ["open", "reverted"]);
  if ((stillOpen ?? 0) === 0) {
    await db.from("alerts").update({ status: "resolved", resolved_at: new Date().toISOString(), resolved_by: auth.userId })
      .eq("order_id", incident.order_id).eq("alert_type", "DATA_TAMPER").in("status", ["open", "acknowledged"]);
  }
  await writeAuditLog({ userId: auth.userId, action: "DATA_INCIDENT_ACKNOWLEDGED", entityType: "data_integrity_incident", entityId: id, newData: { findingCode: incident.finding_code, note: parsed.data.note }, request });
  return ok({ id, status: "acknowledged" });
}
