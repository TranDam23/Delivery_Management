// API /api/admin/blockchain/materialize-hashes: Xem trước hoặc tính bù mã băm cho sự kiện cũ.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { applyMissingHashes, previewMissingHashes } from "@/lib/blockchain/materialize-missing-hashes";

/** Thời gian chạy tối đa của API (giây). */
export const maxDuration = 60;

/** Kiểm tra dữ liệu gửi lên. */
const bodySchema = z.object({ dryRun: z.boolean() }).strict();

/**
 * POST /api/admin/blockchain/materialize-hashes
 * dryRun = true: liệt kê event giao nhận đang chờ nhưng chưa có hash (chỉ đọc).
 * dryRun = false: tính hash từ payload đã lưu bằng đúng bước materialize của hệ thống để worker gửi được.
 */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Dữ liệu không hợp lệ.", 400);

  try {
    if (parsed.data.dryRun) {
      const response = ok(await previewMissingHashes());
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const result = await applyMissingHashes();
    await writeAuditLog({
      userId: auth.userId,
      action: "BLOCKCHAIN_MATERIALIZE_HASHES",
      entityType: "blockchain_event",
      entityId: auth.userId,
      newData: { materialized: result.materialized, failed: result.failed, eventIds: result.items.map((item) => item.eventId) },
      request,
    });
    return ok(result);
  } catch (error) {
    console.error("Materializing missing hashes failed", { message: error instanceof Error ? error.message : "unknown" });
    return fail("Không thể hoàn thiện hash cho các event cũ.", 500);
  }
}
