// Đối chiếu dữ liệu database với blockchain: tìm sai lệch và dựng lại dòng thời gian đơn hàng.

import { BlockchainEventType, BlockchainTransactionStatus, OrderStatusCode } from "@delivery/shared";
import { hashEventPayload } from "@/lib/blockchain/event-payload";
import { warehouseChainTypeToAnchor } from "@/lib/blockchain/anchored-events";
import {
  compareDeliveryEvent,
  compareOrderCreated,
  compareReceiverConfirmation,
  compareWarehouseEvent,
  type FieldDiff,
  type LiveDeliveryEvent,
  type LiveOrder,
  type LiveReceiverDelivery,
  type LiveWarehouseEvent,
} from "@/lib/blockchain/integrity-compare";

/** Mức độ của một phát hiện. */
export type FindingSeverity = "critical" | "warning";

/** Mã loại sai lệch. */
export type FindingCode =
  | "SNAPSHOT_HASH_MISMATCH"
  | "DATA_CHANGED"
  | "SOURCE_MISSING"
  | "CHAIN_EVENT_MISSING"
  | "CHAIN_HASH_MISMATCH"
  | "CHAIN_TYPE_MISMATCH"
  | "CHAIN_EXTRA_EVENT"
  | "TERMINAL_STATUS_NO_EVENT"
  | "STATUS_MISMATCH"
  | "NOT_ANCHORED";

/** Điều chỉnh dữ liệu đã được duyệt và áp dụng (data_corrections.status = applied). */
export interface AppliedCorrection {
  id: string;
  target_table: string;
  target_id: string;
  /** Tên cột của bảng nguồn đã được điều chỉnh, ví dụ cod_amount, status_code, note. */
  fields: string[];
  applied_at: string | null;
}

/** Cột điều chỉnh -> tên trường dùng trong bản chụp đã neo (để biết chênh lệch nào đã có điều chỉnh hợp lệ giải thích). */
const CORRECTION_FIELD_TO_SNAPSHOT_FIELD: Record<string, string> = {
  cod_amount: "codAmount",
  total_fee: "totalFee",
  note: "note",
  event_time: "eventTime",
  package_condition: "packageCondition",
  actual_weight_kg: "actualWeightKg",
};

/** Một sai lệch tìm được trên một đơn. */
export interface IntegrityFinding {
  orderId: string;
  trackingCode: string;
  code: FindingCode;
  severity: FindingSeverity;
  eventId: string | null;
  eventType: string | null;
  message: string;
  diffs: FieldDiff[];
  /** Có audit log ORDER_UPDATED nên thay đổi nhiều khả năng là sửa đơn hợp lệ qua ứng dụng. */
  auditExplained: boolean;
  /** Mã điều chỉnh dữ liệu hợp lệ (có lý do và người duyệt) giải thích được chênh lệch này. */
  explainedByCorrection?: string | null;
}

/** Sự kiện trong hàng đợi blockchain. */
export interface OutboxEvent {
  id: string;
  event_type: string;
  event_data_hash: string | null;
  event_payload: unknown;
  performed_by: string | null;
  delivery_event_id: string | null;
  transaction_hash: string | null;
  block_number: number | null;
  tx_status: string;
  created_at: string;
  /** Admin cho phép ghi muộn nên thứ tự trên chain có thể khác thứ tự nghiệp vụ. */
  late_anchor?: boolean;
}

/** Mốc giao hàng đọc từ database. */
export interface DeliveryEventRow extends LiveDeliveryEvent {
  id: string;
  /** chain_event_type lấy từ idempotency_result; null nếu không xác định. */
  chain_event_type: string | null;
  performed_by: string | null;
  status_name: string | null;
}

/** Sự kiện kho đọc từ database. */
export interface WarehouseEventRow extends LiveWarehouseEvent {
  id: string;
  leg_type: string | null;
  is_return: boolean;
  warehouse_name: string | null;
  /** Dùng khi bổ sung Outbox cho sự kiện kho cũ. */
  performed_by?: string | null;
  attempt_no?: number | null;
  sequence_no?: number | null;
}

/** Xác nhận của người nhận. */
export interface ReceiverDeliveryRow extends LiveReceiverDelivery {
  id: string;
}

/** Toàn bộ dữ liệu của một đơn dùng để đối chiếu. */
export interface OrderBundle {
  order: LiveOrder & { id: string; tracking_code: string; created_at: string; status_code: string; created_by: string | null };
  outbox: OutboxEvent[];
  deliveryEvents: DeliveryEventRow[];
  warehouseEvents: WarehouseEventRow[];
  receiverDeliveries: ReceiverDeliveryRow[];
  /** Số audit log ORDER_UPDATED của đơn và thời điểm gần nhất. */
  orderUpdateAudits: { count: number; lastAt: string | null };
  /** Các điều chỉnh dữ liệu đã áp dụng cho đơn (nếu có). */
  corrections?: AppliedCorrection[];
}

/** Sự kiện đọc từ hợp đồng. */
export interface ChainEvent {
  eventId: string;
  eventType: string;
  performedBy: string;
  eventDataHash: string;
  timestamp: number;
}

/** Kết quả so khớp của một dòng thời gian. */
export type ReplayStatus = "match" | "mismatch" | "pending" | "db_only" | "chain_only";

/** Nội dung một phía (database hoặc chain). */
export interface ReplaySide {
  time: string | null;
  summary: string;
}

/** Một dòng so sánh giữa database và chain. */
export interface ReplayRow {
  key: string;
  label: string;
  eventType: string | null;
  status: ReplayStatus;
  reason: string | null;
  diffs: FieldDiff[];
  db: ReplaySide | null;
  chain: { time: string | null; hash: string; transactionHash: string | null; blockNumber: number | null; index: number } | null;
  txStatus: string | null;
  /** Mốc được ghi bổ sung muộn theo quyết định của admin. */
  lateAnchor?: boolean;
}

/** Kết quả kiểm tra trạng thái đơn. */
export interface StatusCheck {
  /** ok: phù hợp; suspicious: mâu thuẫn với các mốc đã neo; unknown: chưa đủ cơ sở kết luận. */
  level: "ok" | "suspicious" | "unknown";
  message: string;
}

/** Toàn bộ dòng thời gian đã dựng lại. */
export interface ReplayResult {
  rows: ReplayRow[];
  /** Thứ tự các mốc trên chain có giống thứ tự theo thời gian trong database không; null nếu chưa đủ dữ liệu. */
  sequenceMatches: boolean | null;
  dbStatus: string;
  chainLastEventType: string | null;
  /** Trạng thái hiện tại của đơn trong database có mâu thuẫn với các mốc đã neo lên chain không. */
  statusCheck: StatusCheck;
}

/** Các mốc cho thấy đơn đã được lấy hàng hoặc đang vận chuyển: sau đó trạng thái không thể quay về trước lúc lấy hàng. */
const IN_PROGRESS_EVENTS: ReadonlySet<string> = new Set([
  BlockchainEventType.PICKED_UP,
  BlockchainEventType.IN_WAREHOUSE,
  BlockchainEventType.IN_TRANSIT,
  BlockchainEventType.DELIVERING,
  BlockchainEventType.DELIVERY_FAILED,
  BlockchainEventType.RETURNING,
]);

/** Các trạng thái đơn chưa được lấy hàng. */
const PRE_PICKUP_STATUSES: ReadonlySet<string> = new Set([OrderStatusCode.CREATED, OrderStatusCode.PENDING_ASSIGNMENT]);

/**
 * Trạng thái hiện tại của đơn không nằm trong hash nên không chứng minh được, nhưng có thể phát hiện mâu thuẫn với các
 * mốc đã neo: đã giao/hoàn/hủy trên chain mà database ghi trạng thái khác, hoặc đã lấy hàng mà database quay về trước đó.
 * Cố ý chỉ báo các trường hợp chắc chắn sai, vì trạng thái như ASSIGNED hoàn toàn có thể xuất hiện sau khi nhập kho.
 */
export function checkStatusConsistency(statusCode: string, anchoredTypes: ReadonlySet<string>): StatusCheck {
  const terminalChecks: Array<[string, string]> = [
    [BlockchainEventType.DELIVERED, OrderStatusCode.DELIVERED],
    [BlockchainEventType.RETURNED, OrderStatusCode.RETURNED],
    [BlockchainEventType.CANCELLED, OrderStatusCode.CANCELLED],
  ];
  for (const [eventType, expected] of terminalChecks) {
    if (anchoredTypes.has(eventType) && statusCode !== expected) {
      return { level: "suspicious", message: `Trên blockchain đơn đã có mốc ${eventLabel(eventType)} nhưng database đang ghi trạng thái ${statusCode} (đáng lẽ là ${expected}).` };
    }
  }
  if (PRE_PICKUP_STATUSES.has(statusCode)) {
    /** Mốc trên chain cho thấy đơn đã đi xa hơn trạng thái trong database. */
    const progressed = Array.from(anchoredTypes).find((type) => IN_PROGRESS_EVENTS.has(type));
    if (progressed) {
      return { level: "suspicious", message: `Trên blockchain đơn đã có mốc ${eventLabel(progressed)} nhưng database đang ghi trạng thái ${statusCode} (trước lúc lấy hàng).` };
    }
  }
  if (anchoredTypes.size === 0) return { level: "unknown", message: "Chưa có mốc nào được neo lên blockchain để đối chiếu trạng thái." };
  return { level: "ok", message: "Trạng thái hiện tại không mâu thuẫn với các mốc đã neo." };
}

/** Các loại sự kiện đã neo: ưu tiên dữ liệu đọc từ chain, nếu không đọc được thì dùng các event đã confirmed trong database. */
function anchoredEventTypes(bundle: OrderBundle, chain: ChainEvent[] | null): Set<string> {
  if (chain) return new Set(chain.map((event) => event.eventType));
  return new Set(bundle.outbox.filter((event) => event.tx_status === BlockchainTransactionStatus.CONFIRMED).map((event) => event.event_type));
}

/** Mốc trên chain tương ứng với mỗi trạng thái kết thúc. */
const TERMINAL_STATUS_EVENT: Record<string, string> = {
  [OrderStatusCode.DELIVERED]: BlockchainEventType.DELIVERED,
  [OrderStatusCode.RETURNED]: BlockchainEventType.RETURNED,
  [OrderStatusCode.CANCELLED]: BlockchainEventType.CANCELLED,
};

/** Kiểm tra giá trị là object thường. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** bytes32 từ UUID database, giống onChainEventIdFromDatabaseUuid nhưng không phụ thuộc ethers. */
export function chainEventIdFromUuid(uuid: string): string {
  return `0x${uuid.replace(/-/g, "").toLowerCase().padStart(64, "0")}`;
}

/** Mốc kho chưa neo chỉ được coi là "thiếu" khi hệ thống đang neo mốc kho. */
function warehouseChainType(row: WarehouseEventRow): string | null {
  return warehouseChainTypeToAnchor(row);
}

/** Tên tiếng Việt của các loại mốc. */
const EVENT_LABEL: Record<string, string> = {
  ORDER_CREATED: "Tạo đơn",
  PICKED_UP: "Lấy hàng",
  PICKUP_FAILED: "Lấy hàng không thành công",
  IN_WAREHOUSE: "Nhập kho",
  IN_TRANSIT: "Xuất kho trung chuyển",
  DELIVERING: "Bắt đầu giao hàng",
  DELIVERED: "Giao thành công",
  DELIVERY_FAILED: "Giao thất bại",
  RETURNING: "Bắt đầu hoàn hàng",
  RETURNED: "Đã hoàn hàng",
  RECEIVER_CONFIRMED: "Người nhận xác nhận",
  CANCELLED: "Hủy đơn",
};

/** Trả về tên tiếng Việt của loại mốc. */
export function eventLabel(eventType: string): string {
  return EVENT_LABEL[eventType] ?? eventType;
}

/** Kết quả so sự kiện với bản ghi nguồn trong database. */
interface SourceMatch {
  kind: "order" | "delivery" | "warehouse" | "receiver" | "other";
  diffs: FieldDiff[];
  sourceMissing: boolean;
  dbSide: ReplaySide | null;
}

/** Tìm dữ liệu nguồn của một event Outbox và so với bản chụp. */
function matchSource(bundle: OrderBundle, event: OutboxEvent): SourceMatch {
  const payload = isRecord(event.event_payload) ? event.event_payload : {};
  const { order } = bundle;

  if (event.event_type === BlockchainEventType.ORDER_CREATED) {
    return {
      kind: "order",
      diffs: compareOrderCreated(payload, order),
      sourceMissing: false,
      dbSide: { time: order.created_at, summary: `Đơn ${order.tracking_code} được tạo` },
    };
  }

  if (event.delivery_event_id) {
    const row = bundle.deliveryEvents.find((candidate) => candidate.id === event.delivery_event_id);
    if (!row) return { kind: "delivery", diffs: [], sourceMissing: true, dbSide: null };
    return {
      kind: "delivery",
      diffs: compareDeliveryEvent(payload, row, event.event_type),
      sourceMissing: false,
      dbSide: { time: row.event_time, summary: `${row.status_name ?? row.status_code ?? "Cập nhật giao nhận"}${row.note ? ` · ${row.note}` : ""}` },
    };
  }

  if (event.event_type === BlockchainEventType.RECEIVER_CONFIRMED) {
    const deliveryId = typeof payload.deliveryId === "string" ? payload.deliveryId.toLowerCase() : null;
    const row = deliveryId ? bundle.receiverDeliveries.find((candidate) => candidate.id.toLowerCase() === deliveryId) : undefined;
    if (!row) return { kind: "receiver", diffs: [], sourceMissing: true, dbSide: null };
    return {
      kind: "receiver",
      diffs: compareReceiverConfirmation(payload, row),
      sourceMissing: false,
      dbSide: { time: row.received_at, summary: "Người nhận xác nhận đã nhận hàng" },
    };
  }

  const warehouseEventId = typeof payload.warehouseEventId === "string" ? payload.warehouseEventId.toLowerCase() : null;
  if (warehouseEventId) {
    const row = bundle.warehouseEvents.find((candidate) => candidate.id.toLowerCase() === warehouseEventId);
    if (!row) return { kind: "warehouse", diffs: [], sourceMissing: true, dbSide: null };
    return {
      kind: "warehouse",
      diffs: compareWarehouseEvent(payload, row),
      sourceMissing: false,
      dbSide: { time: row.event_time, summary: `${row.event_type === "INBOUND" ? "Nhập kho" : "Xuất kho"}${row.warehouse_name ? ` · ${row.warehouse_name}` : ""}` },
    };
  }

  // Mốc không gắn với bảng nguồn (hủy đơn, hoàn hàng thủ công...): chỉ kiểm tra hash và chain.
  const reason = typeof payload.reason === "string" ? payload.reason : null;
  return { kind: "other", diffs: [], sourceMissing: false, dbSide: { time: event.created_at, summary: reason ? `Ghi nhận: ${reason}` : "Ghi nhận trong Outbox" } };
}

/** Tìm điều chỉnh hợp lệ đã giải thích toàn bộ chênh lệch của một mốc (đúng bảng, đúng dòng, đúng các trường). */
function findCoveringCorrection(
  bundle: OrderBundle,
  kind: SourceMatch["kind"],
  event: OutboxEvent,
  diffs: FieldDiff[],
): AppliedCorrection | undefined {
  const corrections = bundle.corrections ?? [];
  if (corrections.length === 0 || diffs.length === 0) return undefined;
  const payload = isRecord(event.event_payload) ? event.event_payload : {};
  let table: string | null = null;
  let targetId: string | null = null;
  if (kind === "order") { table = "orders"; targetId = bundle.order.id; }
  else if (kind === "delivery") { table = "delivery_events"; targetId = event.delivery_event_id; }
  else if (kind === "warehouse") { table = "warehouse_events"; targetId = typeof payload.warehouseEventId === "string" ? payload.warehouseEventId : null; }
  if (!table || !targetId) return undefined;
  const wanted = targetId.toLowerCase();
  return corrections.find((correction) => {
    if (correction.target_table !== table || correction.target_id.toLowerCase() !== wanted) return false;
    const covered = new Set(correction.fields.map((field) => CORRECTION_FIELD_TO_SNAPSHOT_FIELD[field]).filter(Boolean));
    return diffs.every((diff) => covered.has(diff.field));
  });
}

/** Phát hiện bất thường của một đơn. `chain` null nghĩa là bỏ qua bước đối chiếu với blockchain. */
export function analyzeOrder(bundle: OrderBundle, chain: ChainEvent[] | null): IntegrityFinding[] {
  const findings: IntegrityFinding[] = [];
  const { order } = bundle;
  const auditExplained = bundle.orderUpdateAudits.count > 0;
  /** Thêm một sai lệch vào danh sách kết quả. */
  const add = (partial: Omit<IntegrityFinding, "orderId" | "trackingCode" | "auditExplained"> & { auditExplained?: boolean }): void => {
    findings.push({ orderId: order.id, trackingCode: order.tracking_code, auditExplained: false, ...partial });
  };

  const chainById = new Map((chain ?? []).map((event) => [event.eventId.toLowerCase(), event]));
  const outboxIds = new Set(bundle.outbox.map((event) => chainEventIdFromUuid(event.id)));

  for (const event of bundle.outbox) {
    // 1) Bản chụp trong database có còn băm ra đúng hash đã ghi không.
    if (isRecord(event.event_payload) && event.event_data_hash) {
      const recomputed = hashEventPayload(event.event_payload).hash.toLowerCase();
      if (recomputed !== event.event_data_hash.toLowerCase()) {
        add({
          code: "SNAPSHOT_HASH_MISMATCH", severity: "critical", eventId: event.id, eventType: event.event_type,
          message: `Nội dung bản chụp của sự kiện ${eventLabel(event.event_type)} không còn khớp hash đã ghi.`, diffs: [],
        });
      }
    }

    // 2) Dữ liệu nghiệp vụ hiện tại có còn khớp bản chụp không.
    const source = matchSource(bundle, event);
    if (source.sourceMissing) {
      add({
        code: "SOURCE_MISSING", severity: "critical", eventId: event.id, eventType: event.event_type,
        message: `Dữ liệu nguồn của sự kiện ${eventLabel(event.event_type)} không còn trong database (có thể đã bị xóa).`, diffs: [],
      });
    } else if (source.diffs.length > 0) {
      const explained = source.kind === "order" && auditExplained;
      const correction = findCoveringCorrection(bundle, source.kind, event, source.diffs);
      add({
        code: "DATA_CHANGED", severity: explained || correction ? "warning" : "critical", eventId: event.id, eventType: event.event_type,
        message: correction
          ? `Dữ liệu ${eventLabel(event.event_type)} đã được điều chỉnh hợp lệ (điều chỉnh ${correction.id.slice(0, 8)}), khác với bản chụp lúc neo.`
          : explained
            ? `Dữ liệu ${eventLabel(event.event_type)} khác với lúc ghi lên chain, có audit log sửa đơn qua ứng dụng.`
            : `Dữ liệu ${eventLabel(event.event_type)} trong database đã khác với bản chụp đã neo lên chain.`,
        diffs: source.diffs, auditExplained: explained, explainedByCorrection: correction?.id ?? null,
      });
    }

    // 3) Đối chiếu với blockchain cho event đã confirmed.
    if (chain && event.tx_status === BlockchainTransactionStatus.CONFIRMED) {
      const onChain = chainById.get(chainEventIdFromUuid(event.id));
      if (!onChain) {
        add({
          code: "CHAIN_EVENT_MISSING", severity: "critical", eventId: event.id, eventType: event.event_type,
          message: `Database ghi sự kiện ${eventLabel(event.event_type)} đã confirmed nhưng không thấy trên blockchain.`, diffs: [],
        });
      } else {
        if (event.event_data_hash && onChain.eventDataHash.toLowerCase() !== event.event_data_hash.toLowerCase()) {
          add({
            code: "CHAIN_HASH_MISMATCH", severity: "critical", eventId: event.id, eventType: event.event_type,
            message: `Hash của ${eventLabel(event.event_type)} trong database khác hash đã ghi bất biến trên blockchain.`,
            diffs: [{ field: "eventDataHash", snapshot: onChain.eventDataHash, current: event.event_data_hash }],
          });
        }
        if (onChain.eventType !== event.event_type) {
          add({
            code: "CHAIN_TYPE_MISMATCH", severity: "critical", eventId: event.id, eventType: event.event_type,
            message: `Loại sự kiện trong database (${event.event_type}) khác trên blockchain (${onChain.eventType}).`,
            diffs: [{ field: "eventType", snapshot: onChain.eventType, current: event.event_type }],
          });
        }
      }
    }
  }

  // 4) Sự kiện có trên chain nhưng database không còn bản ghi Outbox tương ứng.
  if (chain) {
    for (const onChain of chain) {
      if (!outboxIds.has(onChain.eventId.toLowerCase())) {
        add({
          code: "CHAIN_EXTRA_EVENT", severity: "critical", eventId: null, eventType: onChain.eventType,
          message: `Blockchain có sự kiện ${eventLabel(onChain.eventType)} mà database không còn bản ghi (có thể đã bị xóa).`, diffs: [],
        });
      }
    }
  }

  // 5) Trạng thái cuối của đơn phải có sự kiện tương ứng trong Outbox.
  const requiredType = TERMINAL_STATUS_EVENT[order.status_code];
  if (requiredType && bundle.outbox.length > 0 && !bundle.outbox.some((event) => event.event_type === requiredType)) {
    add({
      code: "TERMINAL_STATUS_NO_EVENT", severity: "warning", eventId: null, eventType: requiredType,
      message: `Đơn đang ở trạng thái ${order.status_code} nhưng chưa có sự kiện ${eventLabel(requiredType)} nào được ghi nhận.`, diffs: [],
    });
  }

  // 5b) Trạng thái hiện tại mâu thuẫn với các mốc đã neo (ví dụ sửa trạng thái trực tiếp trong database).
  const statusCheck = checkStatusConsistency(order.status_code, anchoredEventTypes(bundle, chain));
  if (statusCheck.level === "suspicious") {
    /** Điều chỉnh đã được duyệt giải thích cho trạng thái lệch. */
    const statusCorrection = (bundle.corrections ?? []).find((item) => item.target_table === "orders" && item.target_id === order.id && item.fields.includes("status_code"));
    add({
      code: "STATUS_MISMATCH", severity: statusCorrection ? "warning" : "critical", eventId: null, eventType: null,
      message: statusCorrection ? `${statusCheck.message} Trạng thái này đã được điều chỉnh hợp lệ (điều chỉnh ${statusCorrection.id.slice(0, 8)}).` : statusCheck.message,
      diffs: [{ field: "status", snapshot: "Theo các mốc đã neo trên blockchain", current: order.status_code }],
      explainedByCorrection: statusCorrection?.id ?? null,
    });
  }

  // 6) Sự kiện giao nhận có trong database nhưng chưa từng được đưa vào Outbox.
  const anchoredDeliveryIds = new Set(bundle.outbox.map((event) => event.delivery_event_id).filter((id): id is string => Boolean(id)));
  for (const row of bundle.deliveryEvents) {
    if (row.chain_event_type && !anchoredDeliveryIds.has(row.id) && bundle.outbox.length > 0) {
      add({
        code: "NOT_ANCHORED", severity: "warning", eventId: null, eventType: row.chain_event_type,
        message: `Sự kiện ${eventLabel(row.chain_event_type)} có trong database nhưng chưa có bản ghi Outbox để neo lên chain.`, diffs: [],
      });
    }
  }

  return findings;
}

/** Dựng dòng thời gian so sánh database với blockchain cho một đơn. */
export function buildReplay(bundle: OrderBundle, chain: ChainEvent[] | null): ReplayResult {
  const { order } = bundle;
  const chainById = new Map((chain ?? []).map((event, index) => [event.eventId.toLowerCase(), { event, index }]));
  const usedChain = new Set<string>();
  const rows: ReplayRow[] = [];

  for (const event of bundle.outbox) {
    const source = matchSource(bundle, event);
    const key = chainEventIdFromUuid(event.id);
    const onChain = chainById.get(key);
    if (onChain) usedChain.add(key);

    const diffs = [...source.diffs];
    let status: ReplayStatus;
    let reason: string | null = null;

    if (source.sourceMissing) {
      status = "mismatch";
      reason = "Dữ liệu nguồn không còn trong database";
    } else if (event.tx_status !== BlockchainTransactionStatus.CONFIRMED) {
      status = event.tx_status === BlockchainTransactionStatus.FAILED ? "mismatch" : "pending";
      reason = event.tx_status === BlockchainTransactionStatus.FAILED ? "Giao dịch ghi chain thất bại" : "Chưa được ghi lên blockchain";
    } else if (chain && !onChain) {
      status = "mismatch";
      reason = "Database ghi đã confirmed nhưng không thấy trên blockchain";
    } else if (onChain && event.event_data_hash && onChain.event.eventDataHash.toLowerCase() !== event.event_data_hash.toLowerCase()) {
      status = "mismatch";
      reason = "Hash trong database khác hash trên blockchain";
    } else if (diffs.length > 0) {
      status = "mismatch";
      reason = "Dữ liệu hiện tại khác bản chụp đã neo";
    } else {
      status = "match";
    }

    rows.push({
      key: event.id,
      label: eventLabel(event.event_type),
      eventType: event.event_type,
      status,
      reason,
      diffs,
      db: source.dbSide,
      chain: onChain
        ? {
          time: new Date(onChain.event.timestamp * 1000).toISOString(),
          hash: onChain.event.eventDataHash,
          transactionHash: event.transaction_hash,
          blockNumber: event.block_number,
          index: onChain.index,
        }
        : null,
      txStatus: event.tx_status,
      lateAnchor: event.late_anchor === true,
    });
  }

  // Sự kiện nghiệp vụ trong database chưa có bản ghi Outbox.
  const anchoredDelivery = new Set(bundle.outbox.map((event) => event.delivery_event_id).filter((id): id is string => Boolean(id)));
  for (const row of bundle.deliveryEvents) {
    if (anchoredDelivery.has(row.id) || !row.chain_event_type) continue;
    rows.push({
      key: `delivery:${row.id}`, label: eventLabel(row.chain_event_type), eventType: row.chain_event_type, status: "db_only",
      reason: "Có trong database nhưng chưa được neo lên blockchain", diffs: [],
      db: { time: row.event_time, summary: `${row.status_name ?? row.status_code ?? "Cập nhật giao nhận"}${row.note ? ` · ${row.note}` : ""}` },
      chain: null, txStatus: null,
    });
  }
  const anchoredWarehouse = new Set(bundle.outbox.map((event) => (isRecord(event.event_payload) && typeof event.event_payload.warehouseEventId === "string" ? event.event_payload.warehouseEventId.toLowerCase() : null)).filter((id): id is string => Boolean(id)));
  for (const row of bundle.warehouseEvents) {
    const type = warehouseChainType(row);
    if (!type || anchoredWarehouse.has(row.id.toLowerCase())) continue;
    rows.push({
      key: `warehouse:${row.id}`, label: eventLabel(type), eventType: type, status: "db_only",
      reason: "Có trong database nhưng chưa được neo lên blockchain", diffs: [],
      db: { time: row.event_time, summary: `${row.event_type === "INBOUND" ? "Nhập kho" : "Xuất kho"}${row.warehouse_name ? ` · ${row.warehouse_name}` : ""}` },
      chain: null, txStatus: null,
    });
  }

  // Sự kiện trên chain mà database không còn Outbox tương ứng.
  for (const [key, { event, index }] of chainById) {
    if (usedChain.has(key)) continue;
    rows.push({
      key: `chain:${key}`, label: eventLabel(event.eventType), eventType: event.eventType, status: "chain_only",
      reason: "Có trên blockchain nhưng database không còn bản ghi tương ứng", diffs: [], db: null,
      chain: { time: new Date(event.timestamp * 1000).toISOString(), hash: event.eventDataHash, transactionHash: null, blockNumber: null, index },
      txStatus: null,
    });
  }

  /** Lấy thời điểm của dòng để sắp xếp. */
  const timeOf = (row: ReplayRow): number => {
    const value = row.db?.time ?? row.chain?.time ?? null;
    const parsed = value ? Date.parse(value) : NaN;
    return Number.isFinite(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
  };
  rows.sort((a, b) => timeOf(a) - timeOf(b));

  // Thứ tự theo thời gian trong database có giống thứ tự ghi trên chain không.
  // Mốc ghi muộn cố ý nằm sau các mốc đã lên chain trước, nên không tính vào kiểm tra thứ tự.
  const both = rows.filter((row) => row.db?.time && row.chain && !row.lateAnchor);
  let sequenceMatches: boolean | null = null;
  if (chain && both.length >= 2) {
    /** Thứ tự trên chain sau khi sắp theo thời gian trong database. */
    const byDb = [...both].sort((a, b) => Date.parse(a.db!.time!) - Date.parse(b.db!.time!)).map((row) => row.chain!.index);
    sequenceMatches = byDb.every((value, position) => position === 0 || value > byDb[position - 1]!);
  }

  const lastChain = chain && chain.length > 0 ? chain[chain.length - 1]! : null;
  return {
    rows,
    sequenceMatches,
    dbStatus: order.status_code,
    chainLastEventType: lastChain?.eventType ?? null,
    statusCheck: checkStatusConsistency(order.status_code, anchoredEventTypes(bundle, chain)),
  };
}
