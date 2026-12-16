// API /api/ai/delivery-risk: Báo cáo rủi ro giao trễ cho điều phối viên.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { buildRiskReport, type RiskReport } from "@/lib/ai/delivery-risk";
import { loadActiveOrdersForRisk } from "@/lib/ai/load-risk-orders";
import { takePublicLookupSlot } from "@/lib/public-lookup-limit";

/** Chạy tối đa khoảng này vì phải đợi Gemini phản hồi. */
export const maxDuration = 60;

/** Thời gian giữ kết quả trong bộ nhớ đệm. */
const CACHE_TTL_MS = 5 * 60 * 1000;
/** Bộ nhớ đệm kết quả. */
const cache = new Map<string, { report: RiskReport; at: number }>();

/**
 * GET /api/ai/delivery-risk[?refresh=1]
 * Dự đoán nguy cơ giao trễ và đề xuất thứ tự xử lý cho điều phối viên (trong phạm vi phụ trách) và admin.
 * Chỉ đọc dữ liệu và trả gợi ý; không đổi trạng thái đơn, không phân công. Kết quả được giữ 5 phút để
 * tiết kiệm hạn mức Gemini, bấm phân tích lại sẽ bỏ qua bộ nhớ đệm nhưng bị giới hạn tần suất.
 */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);

  const refresh = request.nextUrl.searchParams.get("refresh") === "1";
  const cacheKey = auth.userId;
  const cached = cache.get(cacheKey);
  if (!refresh && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return ok({ ...cached.report, cached: true });
  }

  const loaded = await loadActiveOrdersForRisk(auth);
  if (loaded.error) return fail(loaded.error, loaded.status);

  const slot = await takePublicLookupSlot(request, {
    scope: "ai-delivery-risk", limit: 10, windowSeconds: 600, subject: auth.userId,
  });
  const report = await buildRiskReport(loaded.orders, { rateLimited: slot !== "allowed" });

  // Không giữ kết quả khi bị giới hạn tần suất, để lần sau có thể gọi AI.
  if (report.aiStatus !== "rate_limited") cache.set(cacheKey, { report, at: Date.now() });
  return ok({ ...report, cached: false });
}
