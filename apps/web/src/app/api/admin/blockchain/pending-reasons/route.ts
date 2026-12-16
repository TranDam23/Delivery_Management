// API /api/admin/blockchain/pending-reasons: Lý do các sự kiện đang chờ chưa được gửi.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { explainPendingEvents } from "@/lib/blockchain/pending-reasons";

/** Thời gian chạy tối đa của API (giây). */
export const maxDuration = 60;

/**
 * GET /api/admin/blockchain/pending-reasons
 * Giải thích vì sao các event đang chờ gửi chưa được worker gửi, bằng chính bộ kiểm tra điều kiện của worker.
 * Chỉ kiểm tra, không gửi giao dịch nào.
 */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);
  try {
    const result = await explainPendingEvents();
    const response = ok(result);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch (error) {
    console.error("Explaining pending Blockchain events failed", { message: error instanceof Error ? error.message : "unknown" });
    return fail("Không thể kiểm tra lý do các event đang chờ.", 500);
  }
}
