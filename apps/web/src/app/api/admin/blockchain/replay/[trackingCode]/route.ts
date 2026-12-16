// API /api/admin/blockchain/replay/[trackingCode]: Dựng lại dòng thời gian của một đơn để so database với chain.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { analyzeOrder, buildReplay, type ChainEvent } from "@/lib/blockchain/integrity-analysis";
import { fetchChainEvents, loadOrderBundles, ORDER_COLUMNS, type OrderRowForBundle } from "@/lib/blockchain/integrity-data";

/** Thời gian chạy tối đa của API (giây). */
export const maxDuration = 30;

/** Tham số trên đường dẫn API. */
interface RouteParams {
  params: Promise<{ trackingCode: string }>;
}

/**
 * GET /api/admin/blockchain/replay/:trackingCode
 *
 * Dựng lại quy trình của một đơn theo blockchain và theo database rồi đặt cạnh nhau: mốc nào khớp, mốc nào
 * chỉ có ở một phía, mốc nào dữ liệu đã lệch, và thứ tự ghi trên chain có giống thứ tự trong database không.
 * Chỉ đọc. Nếu không đọc được blockchain thì vẫn trả phía database kèm lý do.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const trackingCode = (await params).trackingCode.trim().toUpperCase();
  if (!/^[A-Z0-9-]{8,40}$/.test(trackingCode)) return fail("Mã vận đơn không hợp lệ.", 400);

  const db = getSupabaseServiceClient();
  const { data: order, error } = await db.from("orders").select(ORDER_COLUMNS).eq("tracking_code", trackingCode).maybeSingle();
  if (error) return fail("Không thể tải đơn hàng.", 500);
  if (!order) return fail("Không tìm thấy đơn hàng.", 404);

  let bundle;
  try {
    bundle = (await loadOrderBundles(db, [order as unknown as OrderRowForBundle])).get(order.id);
  } catch (loadError) {
    console.error("Replay: loading bundle failed", { loadError });
    return fail("Không thể tải dữ liệu đơn hàng.", 500);
  }
  if (!bundle) return fail("Không thể tải dữ liệu đơn hàng.", 500);

  let chain: ChainEvent[] | null = null;
  let chainError: string | null = null;
  try {
    chain = await fetchChainEvents(trackingCode);
  } catch (readError) {
    console.error("Replay: reading chain failed", { message: readError instanceof Error ? readError.message : "unknown" });
    chainError = "Không đọc được dữ liệu trên blockchain lúc này. Đang hiển thị phía database.";
  }

  const replay = buildReplay(bundle, chain);
  const findings = analyzeOrder(bundle, chain);
  const response = ok({
    order: { id: bundle.order.id, trackingCode: bundle.order.tracking_code, status: bundle.order.status_code, createdAt: bundle.order.created_at },
    chain: { available: chain !== null, eventCount: chain?.length ?? 0, error: chainError },
    replay,
    findings,
    orderUpdateAudits: bundle.orderUpdateAudits,
  });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
