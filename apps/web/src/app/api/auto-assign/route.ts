// API /api/auto-assign: Xem tình trạng chặng chờ và chạy phân công shipper tự động.

import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { autoAssignLegs, type AutoAssignOptions } from "@/lib/auto-assign";
import { getUserOperationalScope, warehouseBelongsToScope } from "@/lib/dispatcher-scope";

/** Phân công nhiều chặng có thể lâu hơn mặc định. */
export const maxDuration = 60;

/** Cron hợp lệ khi gửi CRON_SECRET qua header x-cron-secret. */
function isCron(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const provided = request.headers.get("x-cron-secret");
  if (!secret || !provided) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(secret);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Xác định người gọi và phạm vi kho được xử lý. */
async function resolveCaller(request: NextRequest): Promise<{ error: Response } | { actorId: string | null; inScope: AutoAssignOptions["inScope"] }> {
  if (isCron(request)) return { actorId: null, inScope: undefined };
  const auth = getAuthFromRequest(request);
  if (!auth) return { error: fail("Unauthorized", 401) };
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return { error: fail("Forbidden", 403) };
  if (auth.roleCode === RoleCode.ADMIN) return { actorId: auth.userId, inScope: undefined };
  const scope = await getUserOperationalScope(auth);
  if (scope.error) return { error: fail(scope.error, 500) };
  if (!scope.warehouseId) return { error: fail("Tài khoản điều phối viên chưa được gán kho phụ trách", 409) };
  return { actorId: auth.userId, inScope: (warehouse) => warehouseBelongsToScope(scope, warehouse) };
}

/** GET — chỉ tính toán, không ghi: cho biết kho nào có chặng chờ mà không còn shipper nhận được. */
export async function GET(request: NextRequest) {
  const caller = await resolveCaller(request);
  if ("error" in caller) return caller.error;
  try {
    const result = await autoAssignLegs({ dryRun: true, inScope: caller.inScope });
    const response = ok({ ready: result.ready, blocked: result.blocked });
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    console.error("Auto-assign status failed", error instanceof Error ? error.message : "unknown");
    return fail("Không đọc được tình trạng phân công.", 500);
  }
}

/** POST — phân công đều các chặng chờ cho shipper còn slot (điều phối viên bấm nút, hoặc cron). */
export async function POST(request: NextRequest) {
  const caller = await resolveCaller(request);
  if ("error" in caller) return caller.error;
  try {
    return ok(await autoAssignLegs({ actorId: caller.actorId, inScope: caller.inScope }));
  } catch (error) {
    console.error("Auto-assign failed", error instanceof Error ? error.message : "unknown");
    return fail("Không phân công tự động được.", 500);
  }
}
