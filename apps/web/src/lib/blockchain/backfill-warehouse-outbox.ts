// Tìm các sự kiện kho chưa có trong hàng đợi blockchain để bổ sung.

import { BlockchainTransactionStatus } from "@delivery/shared";
import { warehouseChainTypeToAnchor } from "@/lib/blockchain/anchored-events";
import { parseInstant } from "@/lib/blockchain/integrity-compare";
import type { OrderBundle, WarehouseEventRow } from "@/lib/blockchain/integrity-analysis";

/**
 * Bổ sung bản ghi Outbox cho sự kiện nhập/xuất kho xảy ra khi việc ghi Blockchain đang tắt.
 * Lõi ở đây là các hàm thuần (xác định ứng viên, dựng payload); phần chạy với database nằm ở backfill-warehouse-outbox-run.ts.
 */

export interface BackfillCandidate {
  warehouseEventId: string;
  orderId: string;
  trackingCode: string;
  /** IN_WAREHOUSE hoặc IN_TRANSIT. */
  chainEventType: string;
  warehouseEventType: string;
  warehouseName: string | null;
  eventTime: string;
  performedBy: string | null;
  /** Lý do KHÔNG thể bổ sung; null nếu có thể bổ sung. */
  blockedReason: string | null;
  /** Đơn đã có mốc muộn hơn lên chain: chỉ gửi được nếu admin cho phép ghi muộn. */
  needsLateAnchor: boolean;
  payload: Record<string, unknown>;
}

/** Loại sự kiện Blockchain tương ứng với một lần nhập/xuất kho; null nếu thao tác này không được ghi lên chain. */
export function chainTypeForWarehouseEvent(row: Pick<WarehouseEventRow, "event_type" | "leg_type">): string | null {
  return warehouseChainTypeToAnchor(row);
}

/** Payload giống hệt payload mà API nhập/xuất kho ghi, để bộ kiểm tra điều kiện gửi và báo cáo toàn vẹn chấp nhận. */
export function buildWarehousePayload(row: WarehouseEventRow): Record<string, unknown> {
  return {
    warehouseEventId: row.id,
    warehouseId: row.warehouse_id,
    warehouseEventType: row.event_type,
    shipmentLegId: row.shipment_leg_id,
    sequenceNo: row.sequence_no ?? null,
    legType: row.leg_type,
    isReturn: row.is_return,
    attemptNo: row.attempt_no ?? 1,
    packageCondition: row.package_condition,
    actualWeightKg: row.actual_weight_kg,
    note: row.note,
    eventTime: row.event_time,
  };
}

/** Kiểm tra giá trị là object thường. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Thời điểm nghiệp vụ của một event Outbox đã confirmed, lấy từ bảng nguồn hoặc payload. */
function confirmedEventTimes(bundle: OrderBundle): number[] {
  const times: number[] = [];
  for (const event of bundle.outbox) {
    if (event.tx_status !== BlockchainTransactionStatus.CONFIRMED) continue;
    let raw: string | null = null;
    if (event.delivery_event_id) {
      raw = bundle.deliveryEvents.find((row) => row.id === event.delivery_event_id)?.event_time ?? null;
    } else if (isRecord(event.event_payload)) {
      const payload = event.event_payload;
      raw = typeof payload.eventTime === "string" ? payload.eventTime : typeof payload.confirmedAt === "string" ? payload.confirmedAt : null;
    }
    const parsed = raw ? parseInstant(raw) : NaN;
    if (Number.isFinite(parsed)) times.push(parsed);
  }
  return times;
}

/** Các sự kiện kho của đơn chưa có Outbox, theo thứ tự thời gian, kèm cờ chặn nếu bổ sung cũng không gửi được. */
export function buildBackfillCandidates(bundle: OrderBundle): BackfillCandidate[] {
  const anchored = new Set(
    bundle.outbox
      .map((event) => (isRecord(event.event_payload) && typeof event.event_payload.warehouseEventId === "string" ? event.event_payload.warehouseEventId.toLowerCase() : null))
      .filter((id): id is string => Boolean(id)),
  );
  const confirmedTimes = confirmedEventTimes(bundle);

  return bundle.warehouseEvents
    .filter((row) => !anchored.has(row.id.toLowerCase()))
    .map((row) => ({ row, chainType: chainTypeForWarehouseEvent(row) }))
    .filter((entry): entry is { row: WarehouseEventRow; chainType: string } => entry.chainType !== null)
    .sort((a, b) => parseInstant(a.row.event_time) - parseInstant(b.row.event_time))
    .map(({ row, chainType }): BackfillCandidate => {
      const time = parseInstant(row.event_time);
      let blockedReason: string | null = null;
      let needsLateAnchor = false;
      if (!row.performed_by) blockedReason = "Không xác định được người thực hiện của sự kiện kho này.";
      else if (!Number.isFinite(time)) blockedReason = "Thời điểm của sự kiện kho không hợp lệ.";
      else if (confirmedTimes.some((confirmed) => confirmed > time)) needsLateAnchor = true;
      return {
        warehouseEventId: row.id,
        orderId: bundle.order.id,
        trackingCode: bundle.order.tracking_code,
        chainEventType: chainType,
        warehouseEventType: row.event_type,
        warehouseName: row.warehouse_name,
        eventTime: row.event_time,
        performedBy: row.performed_by ?? null,
        blockedReason,
        needsLateAnchor,
        payload: buildWarehousePayload(row),
      };
    });
}
