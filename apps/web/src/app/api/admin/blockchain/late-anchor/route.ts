// API /api/admin/blockchain/late-anchor: Xem trước hoặc cho phép ghi muộn các mốc bị chặn vì thứ tự.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { applyLateAnchor, previewLateAnchor } from "@/lib/blockchain/late-anchor";

/** Thời gian chạy tối đa của API (giây). */
export const maxDuration = 60;

/** Kiểm tra dữ liệu gửi lên. */
const bodySchema = z.object({
  dryRun: z.boolean(),
  trackingCodes: z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{8,40}$/)).max(50).optional(),
}).strict();

/**
 * POST /api/admin/blockchain/late-anchor
 * dryRun = true: liệt kê event đang chờ bị chặn vì quy tắc thứ tự "cũ hơn event đã confirmed" (chỉ đọc).
 * dryRun = false: cho phép ghi muộn các event đó để worker gửi tiếp. Mọi kiểm tra toàn vẹn khác vẫn áp dụng.
 */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", 400);
  const codes = parsed.data.trackingCodes && parsed.data.trackingCodes.length > 0 ? parsed.data.trackingCodes : null;

  try {
    if (parsed.data.dryRun) {
      const response = ok(await previewLateAnchor(codes));
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const result = await applyLateAnchor(codes);
    await writeAuditLog({
      userId: auth.userId,
      action: "BLOCKCHAIN_LATE_ANCHOR_ENABLED",
      entityType: "blockchain_event",
      entityId: auth.userId,
      newData: { trackingCodes: codes, eventIds: result.items.map((item) => item.eventId), updated: result.updated },
      request,
    });
    return ok(result);
  } catch (error) {
    console.error("Enabling late anchor failed", { message: error instanceof Error ? error.message : "unknown" });
    return fail("Không thể cho phép ghi muộn.", 500);
  }
}
