// API /api/admin/blockchain/integrity-scan: Quét đơn hàng để tìm sai lệch giữa database và blockchain.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { analyzeOrder, type ChainEvent, type IntegrityFinding } from "@/lib/blockchain/integrity-analysis";
import { syncIncidents, type IncidentSyncResult } from "@/lib/integrity-incidents";
import { fetchChainEvents, loadOrderBundles, ORDER_COLUMNS, type OrderRowForBundle } from "@/lib/blockchain/integrity-data";

/** Mỗi lượt quét đọc blockchain cho từng đơn nên cần thời gian. */
export const maxDuration = 60;

/** Số đơn quét mặc định. */
const DEFAULT_LIMIT = 30;
/** Số đơn quét tối đa. */
const MAX_LIMIT = 60;
/** Số truy vấn blockchain chạy song song. */
const CHAIN_CONCURRENCY = 6;

/** Kết quả một lượt quét. */
interface ScanResult {
  scanned: number;
  /** Các đơn của trang vừa quét, để giao diện thay đúng kết quả của những đơn này khi quét lại. */
  scannedOrderIds: string[];
  nextCursor: string | null;
  done: boolean;
  chainChecked: boolean;
  chainErrors: number;
  findings: IntegrityFinding[];
  /** Kết quả ghi vào sổ sự cố bền vững (null nếu không ghi được). */
  incidents: IncidentSyncResult | null;
}

/** Chạy công việc trên danh sách với số lượng song song giới hạn. */
async function mapWithConcurrency<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  /** Một luồng xử lý, lấy lần lượt phần tử tiếp theo. */
  async function runner(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return results;
}

/**
 * GET /api/admin/blockchain/integrity-scan?cursor=<created_at>&limit=30&chain=1
 *
 * Quét các đơn đã có sự kiện Blockchain (mới nhất trước), dựng lại bản chụp từ các bảng nghiệp vụ hiện tại,
 * so với bản chụp đã neo và với hash trên blockchain. Chỉ đọc, không sửa dữ liệu. Mỗi lượt xử lý một trang
 * đơn, trả `nextCursor` để quét tiếp.
 */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const params = request.nextUrl.searchParams;
  const requestedLimit = Number(params.get("limit") ?? DEFAULT_LIMIT);
  const limit = Number.isInteger(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, MAX_LIMIT) : DEFAULT_LIMIT;
  const cursor = params.get("cursor");
  if (cursor && Number.isNaN(Date.parse(cursor))) return fail("Mốc quét không hợp lệ.", 400);
  const withChain = params.get("chain") !== "0";

  const db = getSupabaseServiceClient();
  let query = db.from("orders")
    .select(`${ORDER_COLUMNS}, blockchain_events!inner(id)`)
    .order("created_at", { ascending: false })
    .limit(limit + 1);
  if (cursor) query = query.lt("created_at", cursor);
  const { data, error } = await query;
  if (error) {
    console.error("Integrity scan: loading orders failed", { code: error.code, message: error.message });
    return fail("Không thể tải danh sách đơn để quét.", 500);
  }

  const rows = (data ?? []) as unknown as OrderRowForBundle[];
  const page = rows.slice(0, limit);
  const done = rows.length <= limit;
  const nextCursor = done || page.length === 0 ? null : page[page.length - 1]!.created_at;

  let bundles;
  try {
    bundles = await loadOrderBundles(db, page);
  } catch (loadError) {
    console.error("Integrity scan: loading bundles failed", { loadError });
    return fail("Không thể tải dữ liệu đơn hàng để quét.", 500);
  }

  let chainErrors = 0;
  const chainByOrder = new Map<string, ChainEvent[] | null>();
  if (withChain) {
    await mapWithConcurrency(page, CHAIN_CONCURRENCY, async (order) => {
      try {
        chainByOrder.set(order.id, await fetchChainEvents(order.tracking_code));
      } catch (chainError) {
        chainErrors += 1;
        chainByOrder.set(order.id, null);
        console.error("Integrity scan: reading chain failed", { orderId: order.id, message: chainError instanceof Error ? chainError.message : "unknown" });
      }
    });
  }

  const findings: IntegrityFinding[] = [];
  for (const order of page) {
    const bundle = bundles.get(order.id);
    if (bundle) findings.push(...analyzeOrder(bundle, chainByOrder.get(order.id) ?? null));
  }

  // Ghi bất thường vào sổ sự cố bền vững: sửa lại dữ liệu sau đó không làm mất vết. Lỗi ghi sổ không làm hỏng lượt quét.
  let incidents: IncidentSyncResult | null = null;
  if (params.get("persist") !== "0") {
    try {
      const chainChecked = new Set(page.filter((order) => chainByOrder.get(order.id)).map((order) => order.id));
      incidents = await syncIncidents(findings, page.map((order) => order.id), chainChecked);
    } catch (syncError) {
      console.error("Integrity scan: saving incidents failed", { message: syncError instanceof Error ? syncError.message : "unknown" });
    }
  }

  const result: ScanResult = { scanned: page.length, scannedOrderIds: page.map((order) => order.id), nextCursor, done, chainChecked: withChain, chainErrors, findings, incidents };
  const response = ok(result);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
