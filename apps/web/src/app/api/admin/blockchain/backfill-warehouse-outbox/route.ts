// API /api/admin/blockchain/backfill-warehouse-outbox: Xem trước hoặc bổ sung sự kiện kho còn thiếu vào hàng đợi blockchain.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { applyWarehouseOutboxBackfill, previewWarehouseOutboxBackfill } from "@/lib/blockchain/backfill-warehouse-outbox-run";

/** Thời gian chạy tối đa của API (giây). */
export const maxDuration = 60;

/** Kiểm tra dữ liệu gửi lên. */
const bodySchema = z.object({
  dryRun: z.boolean(),
  /** Cho phép ghi muộn các sự kiện của đơn đã có mốc muộn hơn lên chain. */
  allowLate: z.boolean().optional(),
  trackingCodes: z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{8,40}$/)).max(50).optional(),
}).strict();

/**
 * POST /api/admin/blockchain/backfill-warehouse-outbox
 * dryRun = true: liệt kê sự kiện kho chưa có Outbox và cái nào bổ sung được (chỉ đọc).
 * dryRun = false: bổ sung Outbox pending cho các sự kiện đủ điều kiện (chỉ thêm bản ghi mới).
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
      const response = ok(await previewWarehouseOutboxBackfill(codes));
      response.headers.set("Cache-Control", "no-store");
      return response;
    }
    const result = await applyWarehouseOutboxBackfill(codes, parsed.data.allowLate === true);
    await writeAuditLog({
      userId: auth.userId,
      action: "BLOCKCHAIN_BACKFILL_WAREHOUSE_OUTBOX",
      entityType: "blockchain_event",
      entityId: auth.userId,
      newData: { trackingCodes: codes, allowLate: parsed.data.allowLate === true, created: result.created, skipped: result.skipped, failed: result.failed, disabled: result.disabled },
      request,
    });
    return ok(result);
  } catch (error) {
    console.error("Backfilling warehouse Outbox failed", { message: error instanceof Error ? error.message : "unknown" });
    return fail("Không thể bổ sung Outbox cho sự kiện kho.", 500);
  }
}
