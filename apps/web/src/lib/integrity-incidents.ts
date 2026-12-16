// Đồng bộ kết quả quét toàn vẹn thành danh sách sự cố.

import { looseDb } from "@/lib/correction-service";
import { analyzeOrder, type IntegrityFinding } from "@/lib/blockchain/integrity-analysis";
import { loadOrderBundles, ORDER_COLUMNS, type OrderRowForBundle } from "@/lib/blockchain/integrity-data";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Bất thường cần ghi thành sự cố: nghiêm trọng, không có audit sửa đơn và không có điều chỉnh hợp lệ nào giải thích. */
export function isIncidentWorthy(finding: IntegrityFinding): boolean {
  return finding.severity === "critical" && !finding.auditExplained && !finding.explainedByCorrection;
}

/** Khóa nhận diện một sự cố, tránh tạo trùng. */
export function incidentFingerprint(finding: Pick<IntegrityFinding, "orderId" | "code" | "eventId">): string {
  return `${finding.orderId}:${finding.code}:${finding.eventId ?? "-"}`;
}

/** Mã phát hiện chỉ có thể xác nhận đã hết khi lượt quét có đối chiếu blockchain (tránh báo "đã hoàn tác" nhầm ở lượt quét chỉ đọc database). */
const CHAIN_DEPENDENT_CODES = new Set(["CHAIN_EVENT_MISSING", "CHAIN_HASH_MISMATCH", "CHAIN_TYPE_MISMATCH", "CHAIN_EXTRA_EVENT", "STATUS_MISMATCH"]);

/** Số sự cố tạo mới, mở lại, đã hoàn tác. */
export interface IncidentSyncResult { created: number; reopened: number; reverted: number }

/** Sự cố đã có trong database. */
interface ExistingIncident {
  id: string;
  fingerprint: string;
  order_id: string;
  finding_code: string;
  status: "open" | "reverted" | "acknowledged";
  recurrence: number;
  reverted_at: string | null;
  diffs: unknown;
}

/** Dấu vân tay của nội dung lệch, không phụ thuộc thứ tự khóa (jsonb trong database đổi thứ tự khóa). */
function diffSignature(diffs: unknown): string {
  const list = Array.isArray(diffs) ? (diffs as Array<Record<string, unknown>>) : [];
  return JSON.stringify(list.map((diff) => [diff.field ?? null, diff.current ?? null]).map((pair) => JSON.stringify(pair)).sort());
}

/**
 * Đồng bộ kết quả quét vào sổ sự cố bền vững:
 *  - bất thường mới: ghi sự cố + cảnh báo DATA_TAMPER cho Admin;
 *  - bất thường xuất hiện lại sau khi đã hoàn tác: mở lại (tăng số lần tái diễn) và cảnh báo lại;
 *  - sự cố đã ghi nhận cũng được mở lại nếu dữ liệu từng trở về đúng rồi lại bị sửa, hoặc bị sửa sang giá trị khác;
 *  - bất thường biến mất (dữ liệu được sửa lại như cũ): chuyển "đã hoàn tác" nhưng KHÔNG xóa, vẫn lưu vết và cảnh báo vẫn mở tới khi Admin ghi nhận.
 * `chainCheckedOrderIds` là tập đơn mà lượt quét đã đối chiếu blockchain thành công.
 */
export async function syncIncidents(
  findings: IntegrityFinding[],
  scannedOrderIds: string[],
  chainCheckedOrderIds: ReadonlySet<string>,
  now: Date = new Date(),
): Promise<IncidentSyncResult> {
  const result: IncidentSyncResult = { created: 0, reopened: 0, reverted: 0 };
  if (scannedOrderIds.length === 0) return result;
  const db = looseDb();
  const nowIso = now.toISOString();

  const { data: existingRows, error } = await db.from("data_integrity_incidents")
    .select("id, fingerprint, order_id, finding_code, status, recurrence, reverted_at, diffs").in("order_id", scannedOrderIds);
  if (error) throw new Error(error.message);
  const existing = new Map<string, ExistingIncident>(((existingRows ?? []) as ExistingIncident[]).map((row) => [row.fingerprint, row]));

  const current = new Map<string, IntegrityFinding>();
  for (const finding of findings) if (isIncidentWorthy(finding)) current.set(incidentFingerprint(finding), finding);

  const alertOrders = new Map<string, IntegrityFinding>();
  for (const [fingerprint, finding] of current) {
    const known = existing.get(fingerprint);
    const details = { message: finding.message, diffs: finding.diffs as unknown, severity: finding.severity, last_detected_at: nowIso };
    if (!known) {
      const { error: insertError } = await db.from("data_integrity_incidents").insert({
        fingerprint, order_id: finding.orderId, tracking_code: finding.trackingCode, finding_code: finding.code,
        event_id: finding.eventId, event_type: finding.eventType, severity: finding.severity, message: finding.message, diffs: finding.diffs,
        status: "open", first_detected_at: nowIso, last_detected_at: nowIso,
      });
      if (insertError && insertError.code !== "23505") throw new Error(insertError.message);
      if (!insertError) { result.created += 1; alertOrders.set(finding.orderId, finding); }
    } else if (known.status === "reverted"
      // Ghi nhận chỉ đóng lần vi phạm đã xem xét, không cho phép lần sửa sau đó đi qua im lặng.
      || (known.status === "acknowledged" && (known.reverted_at !== null || diffSignature(known.diffs) !== diffSignature(finding.diffs)))) {
      // Nội dung ghi nhận cũ vẫn còn trong nhật ký hệ thống (DATA_INCIDENT_ACKNOWLEDGED).
      const { error: updateError } = await db.from("data_integrity_incidents")
        .update({ ...details, status: "open", recurrence: known.recurrence + 1, reverted_at: null, acknowledged_by: null, acknowledged_at: null, acknowledge_note: null }).eq("id", known.id);
      if (updateError) throw new Error(updateError.message);
      result.reopened += 1;
      alertOrders.set(finding.orderId, finding);
    } else {
      const { error: updateError } = await db.from("data_integrity_incidents").update(details).eq("id", known.id);
      if (updateError) throw new Error(updateError.message);
    }
  }

  // Sự cố đang mở mà lượt quét này không còn thấy nữa: dữ liệu đã được sửa lại. Giữ nguyên sự cố, chỉ đổi trạng thái.
  const revertedIds: string[] = [];
  for (const incident of existing.values()) {
    if (incident.status !== "open" || current.has(incident.fingerprint)) continue;
    if (CHAIN_DEPENDENT_CODES.has(incident.finding_code) && !chainCheckedOrderIds.has(incident.order_id)) continue;
    revertedIds.push(incident.id);
  }
  // Sự cố ghi nhận lúc dữ liệu còn sai, nay đã đúng: đánh dấu thời điểm trở lại đúng để lần sửa sau được phát hiện.
  const settledIds = [...existing.values()]
    .filter((incident) => incident.status === "acknowledged" && !incident.reverted_at && !current.has(incident.fingerprint)
      && !(CHAIN_DEPENDENT_CODES.has(incident.finding_code) && !chainCheckedOrderIds.has(incident.order_id)))
    .map((incident) => incident.id);
  if (settledIds.length > 0) {
    const { error: settleError } = await db.from("data_integrity_incidents").update({ reverted_at: nowIso }).in("id", settledIds);
    if (settleError) throw new Error(settleError.message);
  }
  if (revertedIds.length > 0) {
    const { error: revertError } = await db.from("data_integrity_incidents").update({ status: "reverted", reverted_at: nowIso }).in("id", revertedIds);
    if (revertError) throw new Error(revertError.message);
    result.reverted = revertedIds.length;
  }

  for (const [orderId, finding] of alertOrders) {
    const { error: alertError } = await db.from("alerts").insert({
      order_id: orderId,
      alert_type: "DATA_TAMPER",
      title: `Đơn ${finding.trackingCode}: dữ liệu bị thay đổi bất thường`,
      message: `${finding.message} Sự cố được lưu vĩnh viễn; sửa lại dữ liệu cũng không làm mất cảnh báo. Admin cần ghi nhận nguyên nhân.`,
      details: { findingCode: finding.code, eventType: finding.eventType },
    });
    if (alertError && alertError.code !== "23505") console.error("Không tạo được cảnh báo DATA_TAMPER", alertError.message);
  }
  return result;
}

/** Khóa lưu vị trí quét. */
const CURSOR_KEY = "INTEGRITY_SCAN_CURSOR";

/**
 * Lượt quét toàn vẹn định kỳ chỉ đọc database (không gọi blockchain) cho một nhóm đơn, quay vòng qua toàn bộ đơn có sự kiện Blockchain.
 * Nhờ vậy việc sửa dữ liệu rồi sửa lại giữa hai lần Admin quét thủ công vẫn bị bắt nếu rơi vào đúng lượt quét.
 */
export async function runIntegrityPass(limit = 40): Promise<IncidentSyncResult & { scanned: number }> {
  const db = getSupabaseServiceClient();
  const loose = looseDb();
  const { data: cursorRow } = await loose.from("system_settings").select("id, value").eq("key", CURSOR_KEY).maybeSingle();
  const cursor = cursorRow?.value && !Number.isNaN(Date.parse(cursorRow.value)) ? cursorRow.value : null;

  let query = db.from("orders").select(`${ORDER_COLUMNS}, blockchain_events!inner(id)`).order("created_at", { ascending: false }).limit(limit + 1);
  if (cursor) query = query.lt("created_at", cursor);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as OrderRowForBundle[];
  const page = rows.slice(0, limit);
  const done = rows.length <= limit;
  const nextCursor = done || page.length === 0 ? null : page[page.length - 1]!.created_at;

  const bundles = await loadOrderBundles(db, page);
  const findings: IntegrityFinding[] = [];
  for (const order of page) {
    const bundle = bundles.get(order.id);
    if (bundle) findings.push(...analyzeOrder(bundle, null));
  }
  const synced = await syncIncidents(findings, page.map((order) => order.id), new Set());

  if (cursorRow) await loose.from("system_settings").update({ value: nextCursor ?? "" }).eq("id", cursorRow.id);
  else await loose.from("system_settings").insert({ key: CURSOR_KEY, value: nextCursor ?? "", description: "Mốc quay vòng của lượt quét toàn vẹn dữ liệu định kỳ" });
  return { ...synced, scanned: page.length };
}
