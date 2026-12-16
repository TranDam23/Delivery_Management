// Kiểm tra toàn vẹn ngay khi một đơn bị thay đổi.

import { analyzeOrder, type ChainEvent, type IntegrityFinding, type OrderBundle } from "@/lib/blockchain/integrity-analysis";
import { fetchChainEvents, loadOrderBundles, ORDER_COLUMNS, type OrderRowForBundle } from "@/lib/blockchain/integrity-data";
import { incidentFingerprint, syncIncidents, type IncidentSyncResult } from "@/lib/integrity-incidents";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Giá trị của dòng orders tại đúng lần thay đổi (bản ghi mới do database phát ra). */
export type ObservedOrderRow = Record<string, unknown>;

/** Các trường chữ của đơn được so sánh. */
const TEXT_FIELDS = ["sender_id", "receiver_id", "pickup_address_id", "delivery_address_id", "pickup_warehouse_id", "delivery_warehouse_id", "service_type"] as const;
/** Các trường số của đơn được so sánh. */
const NUMBER_FIELDS = ["cod_amount", "total_fee"] as const;

/**
 * Dựng lại đơn theo đúng giá trị của lần thay đổi. Nhờ vậy việc sửa rồi trả lại ngay vẫn bị đối chiếu,
 * dù lúc kiểm tra database đã trở về giá trị cũ.
 */
export function applyObservedValues(bundle: OrderBundle, observed: ObservedOrderRow, statusCode: string | null): OrderBundle {
  const order: Record<string, unknown> = { ...bundle.order };
  if (statusCode) order.status_code = statusCode;
  for (const field of TEXT_FIELDS) if (field in observed) order[field] = observed[field] ?? null;
  for (const field of NUMBER_FIELDS) if (observed[field] !== undefined && observed[field] !== null) order[field] = Number(observed[field]);
  return { ...bundle, order: order as unknown as OrderBundle["order"] };
}

/** Gộp phát hiện của lần thay đổi và của dữ liệu hiện tại, không lặp cùng một chỗ lệch. */
export function mergeFindings(observed: IntegrityFinding[], current: IntegrityFinding[]): IntegrityFinding[] {
  const merged = new Map<string, IntegrityFinding>();
  for (const finding of [...observed, ...current]) {
    // Giữ bản của lần thay đổi quan sát được nếu cả hai cùng lệch một chỗ.
    const key = incidentFingerprint(finding);
    if (!merged.has(key)) merged.set(key, finding);
  }
  return [...merged.values()];
}

/** Kết quả kiểm tra một đơn. */
export interface OrderCheckResult extends IncidentSyncResult { found: boolean; chainChecked: boolean; findings: number }

/** Đối chiếu một đơn vừa thay đổi với blockchain và ghi sổ sự cố ngay. */
export async function checkOrderChange(orderId: string, observed: ObservedOrderRow | null): Promise<OrderCheckResult> {
  const empty = { found: false, chainChecked: false, findings: 0, created: 0, reopened: 0, reverted: 0 };
  const db = getSupabaseServiceClient();
  const { data, error } = await db.from("orders").select(`${ORDER_COLUMNS}, blockchain_events!inner(id)`).eq("id", orderId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return empty; // Đơn chưa có sự kiện blockchain thì không có gì để đối chiếu.

  const order = data as unknown as OrderRowForBundle;
  const bundle = (await loadOrderBundles(db, [order])).get(order.id);
  if (!bundle) return empty;

  let chain: ChainEvent[] | null = null;
  try {
    chain = await fetchChainEvents(order.tracking_code);
  } catch (chainError) {
    console.error("Realtime integrity: reading chain failed", { orderId, message: chainError instanceof Error ? chainError.message : "unknown" });
  }

  let observedFindings: IntegrityFinding[] = [];
  if (observed) {
    let statusCode: string | null = null;
    if (typeof observed.status_id === "string") {
      const status = await db.from("order_statuses").select("code").eq("id", observed.status_id).maybeSingle();
      if (status.error) throw new Error(status.error.message);
      statusCode = status.data?.code ?? null;
    }
    observedFindings = analyzeOrder(applyObservedValues(bundle, observed, statusCode), chain);
  }

  const findings = mergeFindings(observedFindings, analyzeOrder(bundle, chain));
  const synced = await syncIncidents(findings, [order.id], new Set(chain ? [order.id] : []));
  return { found: true, chainChecked: chain !== null, findings: findings.length, ...synced };
}
