// API /api/admin/data-corrections/[id]: Duyệt hoặc từ chối một yêu cầu điều chỉnh dữ liệu.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { approveCorrection, isFailure, rejectCorrection } from "@/lib/correction-service";

/** Kiểm tra dữ liệu gửi lên. */
const bodySchema = z.object({ action: z.enum(["approve", "reject"]), note: z.string().trim().max(500).optional() });

/** PATCH /api/admin/data-corrections/:id — Admin duyệt (áp dụng ngay) hoặc từ chối yêu cầu điều chỉnh. */
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);
  const { id } = await params;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!id || !parsed.success) return fail("Dữ liệu không hợp lệ", 400);
  if (parsed.data.action === "reject") {
    if (!parsed.data.note) return fail("Từ chối phải kèm lý do.", 400);
    const rejected = await rejectCorrection(auth, id, parsed.data.note, request);
    return isFailure(rejected) ? fail(rejected.error, rejected.status) : ok(rejected);
  }
  const approved = await approveCorrection(auth, id, parsed.data.note, request);
  return isFailure(approved) ? fail(approved.error, approved.status) : ok(approved);
}
