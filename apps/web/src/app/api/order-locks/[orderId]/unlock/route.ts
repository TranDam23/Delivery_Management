// API /api/order-locks/[orderId]/unlock: Mở khóa đơn quá hạn và đặt hạn giao mới.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";

/** Kiểm tra dữ liệu gửi lên. */
const bodySchema = z.object({
  newDueAt: z.string().refine((value) => !Number.isNaN(Date.parse(value)), "Hạn giao mới không hợp lệ"),
  note: z.string().trim().min(10, "Lý do mở khóa tối thiểu 10 ký tự.").max(1000),
});

/** POST /api/order-locks/:orderId/unlock — Admin mở khóa đơn quá hạn, đặt hạn giao mới và ghi lý do. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ orderId: string }> }) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Chỉ Admin được mở khóa đơn", 403);
  const { orderId } = await params;
  if (!z.string().uuid().safeParse(orderId).success) return fail("Mã đơn không hợp lệ", 400);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ", 400);
  const newDueAt = new Date(parsed.data.newDueAt).toISOString();

  const { error } = await looseDb().rpc("unlock_overdue_order", { p_order: orderId, p_actor: auth.userId, p_new_due: newDueAt, p_note: parsed.data.note });
  if (error) {
    if (error.message.includes("UNLOCK_DEADLINE_INVALID")) return fail("Hạn giao mới phải ở tương lai.", 400);
    if (error.message.includes("ORDER_NOT_LOCKED")) return fail("Đơn không còn trong danh sách quá hạn.", 409);
    console.error("unlock_overdue_order failed", { code: error.code, message: error.message });
    return fail("Không mở khóa được đơn.", 500);
  }
  await writeAuditLog({ userId: auth.userId, action: "ORDER_UNLOCKED", entityType: "order", entityId: orderId, newData: { newDueAt, note: parsed.data.note }, request });
  return ok({ orderId, newDueAt });
}
