// Kiểm tra một sự kiện đang chờ (dữ liệu, toàn vẹn, thứ tự nghiệp vụ) trước khi gửi lên chain.

import { z } from "zod";
import {
  BlockchainEventType,
  BlockchainTransactionStatus,
  OrderStatusCode,
  ShipmentLegType,
  WarehouseEventType,
} from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import {
  actorAddressForUser,
  onChainEventIdFromDatabaseUuid,
} from "@/lib/blockchain/record-event";
import {
  BlockchainEventIntegrityError,
  verifyAndRecordBlockchainEventIntegrity,
} from "@/lib/blockchain/event-integrity";
import {
  dispatchBlockchainEvent,
  MANUAL_DISPATCH_CONTEXT,
  isBlockchainWriteEnabled,
  type DispatchBlockchainEventOutcome,
} from "@/lib/blockchain/queue-event";
import { isWarehouseAnchoringEnabled } from "@/lib/blockchain/anchored-events";
import { preflightBlockchainWrite } from "@/lib/blockchain/provider";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Mẫu chuỗi mã băm 32 byte. */
const BYTES32_PATTERN = /^0x[0-9a-f]{64}$/i;
/** Kiểm tra định dạng UUID. */
const UUID_SCHEMA = z.string().uuid();

/** Mốc giao hàng trong database, dùng để xác định thứ tự. */
interface BusinessEventReference {
  id: string;
  delivery_id: string;
  event_time: string;
  idempotency_result: unknown;
}

/** Bản ghi người nhận xác nhận, dùng để xác định thứ tự. */
interface ReceiverDeliveryReference {
  id: string;
  order_id: string;
  received_at: string | null;
  shipment_leg_id: string | null;
  shipment_legs: ShipmentLegReference | ShipmentLegReference[] | null;
}

/** Một dòng của bảng blockchain_events kèm thông tin đơn hàng. */
interface BlockchainEventRow {
  id: string;
  order_id: string;
  event_type: string;
  event_data_hash: string | null;
  event_payload: unknown;
  performed_by: string | null;
  transaction_hash: string | null;
  tx_status: string;
  delivery_event_id: string | null;
  /** Admin cho phép ghi muộn: bỏ qua quy tắc thứ tự, mốc nghiệp vụ cũ được ghi sau các mốc đã lên chain. */
  late_anchor: boolean;
  delivery_events: BusinessEventReference | BusinessEventReference[] | null;
  orders: {
    tracking_code: string;
    created_at: string;
    order_created_outbox_required: boolean;
    order_statuses: { code: string } | { code: string }[] | null;
  } | {
    tracking_code: string;
    created_at: string;
    order_created_outbox_required: boolean;
    order_statuses: { code: string } | { code: string }[] | null;
  }[] | null;
}

/** Chặng vận chuyển liên quan tới sự kiện. */
interface ShipmentLegReference {
  order_id: string;
  leg_type: string;
  sequence_no: number;
  is_return: boolean;
}

/** Sự kiện nhập hoặc xuất kho. */
interface WarehouseEventReference {
  id: string;
  order_id: string;
  shipment_leg_id: string;
  event_type: string;
  event_time: string;
  shipment_legs: ShipmentLegReference | ShipmentLegReference[] | null;
}

/** Một mốc nghiệp vụ đã gộp từ nhiều nguồn để so thứ tự. */
interface BusinessOrderEvent {
  sourceId: string;
  sourceType: "order" | "delivery" | "warehouse" | "receiver";
  eventType: string;
  eventTime: string;
  blockchainEvent: BlockchainEventRow | null;
}

/** Bộ đếm kết quả của một lượt gửi. */
interface DispatchSummary {
  processed: number;
  confirmed: number;
  submitted: number;
  skipped: number;
  failed: number;
  unknown: number;
}

/** Khóa trong bộ nhớ theo từng đơn, tránh xử lý song song cùng một đơn. */
const orderDispatchLocks = new Map<string, Promise<void>>();

/** Cộng kết quả gửi vào bộ đếm. */
function incrementOutcome(summary: DispatchSummary, outcome: DispatchBlockchainEventOutcome) {
  summary[outcome] += 1;
}

/** Lấy mã đơn của sự kiện. */
function getTrackingCode(event: BlockchainEventRow): string | null {
  if (Array.isArray(event.orders)) return event.orders[0]?.tracking_code ?? null;
  return event.orders?.tracking_code ?? null;
}

/** Lấy thời điểm tạo đơn. */
function getOrderCreatedAt(event: BlockchainEventRow): string | null {
  if (Array.isArray(event.orders)) return event.orders[0]?.created_at ?? null;
  return event.orders?.created_at ?? null;
}

/** Cho biết đơn có bắt buộc ghi mốc tạo đơn lên chain không. */
function getOrderCreatedOutboxRequired(event: BlockchainEventRow): boolean | null {
  const order = Array.isArray(event.orders) ? event.orders[0] : event.orders;
  return typeof order?.order_created_outbox_required === "boolean"
    ? order.order_created_outbox_required
    : null;
}

/** Lấy mã trạng thái hiện tại của đơn. */
function getOrderStatusCode(event: BlockchainEventRow): string | null {
  const order = Array.isArray(event.orders) ? event.orders[0] : event.orders;
  if (!order?.order_statuses) return null;
  return Array.isArray(order.order_statuses)
    ? order.order_statuses[0]?.code ?? null
    : order.order_statuses.code;
}

/** Kiểm tra giá trị là object thường. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Lấy chặng vận chuyển của sự kiện kho. */
function getWarehouseLeg(
  event: WarehouseEventReference,
): ShipmentLegReference | null {
  if (!event.shipment_legs) return null;
  return Array.isArray(event.shipment_legs)
    ? event.shipment_legs[0] ?? null
    : event.shipment_legs;
}

/** Lấy chặng vận chuyển của mốc giao hàng. */
function getDeliveryLeg(
  delivery: ReceiverDeliveryReference,
): ShipmentLegReference | null {
  if (!delivery.shipment_legs) return null;
  return Array.isArray(delivery.shipment_legs)
    ? delivery.shipment_legs[0] ?? null
    : delivery.shipment_legs;
}

/** Đổi sự kiện kho thành loại mốc trên chain (nhập kho hoặc đang trung chuyển). */
function getWarehouseBlockchainEventType(event: WarehouseEventReference): BlockchainEventType | null {
  const leg = getWarehouseLeg(event);
  if (!leg) return null;
  if (event.event_type === WarehouseEventType.INBOUND) return BlockchainEventType.IN_WAREHOUSE;
  if (event.event_type === WarehouseEventType.OUTBOUND && leg.leg_type === ShipmentLegType.TRANSFER) {
    return BlockchainEventType.IN_TRANSIT;
  }
  return null;
}

/** Lấy mã sự kiện kho từ payload, nếu hợp lệ. */
function getWarehouseEventId(event: BlockchainEventRow): string | null {
  if (!isRecord(event.event_payload)) return null;
  const warehouseEventId = event.event_payload.warehouseEventId;
  return typeof warehouseEventId === "string" && UUID_SCHEMA.safeParse(warehouseEventId).success
    ? warehouseEventId
    : null;
}

/** Lấy loại mốc bắt buộc ghi chain của một mốc giao hàng. */
function getMandatoryChainEventType(event: BusinessEventReference): string | null {
  if (
    typeof event.idempotency_result !== "object"
    || event.idempotency_result === null
    || Array.isArray(event.idempotency_result)
  ) {
    return null;
  }
  const result = event.idempotency_result as Record<string, unknown>;
  if (
    typeof result.chain_event_type !== "string"
    || !Object.values(BlockchainEventType).includes(
      result.chain_event_type as (typeof BlockchainEventType)[keyof typeof BlockchainEventType],
    )
  ) {
    return null;
  }
  return result.chain_event_type;
}

/** Đổi thời gian ISO thành micro giây để so sánh chính xác; trả null nếu không hợp lệ. */
function getEventTimeMicros(eventTime: string): number | null {
  const match = eventTime.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/,
  );
  if (!match) return null;

  const [
    ,
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
    secondText,
    fractionText = "",
    timezoneText,
  ] = match;
  if (timezoneText === undefined) return null;

  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (month < 1 || month > 12) return null;
  const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (
    daysInMonth === undefined
    || day < 1
    || day > daysInMonth
    || hour > 23
    || minute > 59
    || second > 59
  ) {
    return null;
  }

  let offsetMinutes = 0;
  if (timezoneText !== "Z") {
    const offsetMatch = timezoneText.match(/^([+-])(\d{2})(?::?(\d{2}))?$/);
    if (!offsetMatch) return null;
    const offsetHours = Number(offsetMatch[2]);
    const offsetMinutesPart = Number(offsetMatch[3] ?? "0");
    if (offsetHours > 23 || offsetMinutesPart > 59) return null;
    offsetMinutes = (offsetHours * 60 + offsetMinutesPart)
      * (offsetMatch[1] === "+" ? 1 : -1);
  }

  const localDate = new Date(0);
  localDate.setUTCFullYear(year, month - 1, day);
  localDate.setUTCHours(hour, minute, second, 0);
  if (!Number.isFinite(localDate.getTime())) return null;
  if (
    localDate.getUTCFullYear() !== year
    || localDate.getUTCMonth() !== month - 1
    || localDate.getUTCDate() !== day
    || localDate.getUTCHours() !== hour
    || localDate.getUTCMinutes() !== minute
    || localDate.getUTCSeconds() !== second
  ) {
    return null;
  }

  const epochMilliseconds = localDate.getTime() - offsetMinutes * 60_000;
  const microseconds = Number(fractionText.padEnd(6, "0"));
  return epochMilliseconds * 1000 + microseconds;
}

/** Chạy công việc tuần tự theo từng đơn hàng. */
async function withOrderDispatchLock<T>(orderId: string, work: () => Promise<T>): Promise<T> {
  const previous = orderDispatchLocks.get(orderId) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => current);
  orderDispatchLocks.set(orderId, queued);

  await previous;
  try {
    return await work();
  } finally {
    release();
    if (orderDispatchLocks.get(orderId) === queued) {
      orderDispatchLocks.delete(orderId);
    }
  }
}

/** Đọc một sự kiện blockchain kèm thông tin đơn. */
async function loadEvent(
  supabase: ReturnType<typeof getSupabaseServiceClient>,
  eventId: string,
): Promise<{ event: BlockchainEventRow | null; error: unknown }> {
  const { data, error } = await supabase
    .from("blockchain_events")
    .select(
      "id, order_id, event_type, event_data_hash, event_payload, performed_by, transaction_hash, tx_status, delivery_event_id, late_anchor, delivery_events(id, delivery_id, event_time, idempotency_result), orders(tracking_code, created_at, order_created_outbox_required, order_statuses(code))",
    )
    .eq("id", eventId)
    .maybeSingle();
  return { event: data as BlockchainEventRow | null, error };
}

/** Tùy chọn khi gửi một sự kiện đang chờ. */
export interface DispatchPendingBlockchainEventOptions {
  authorization?: typeof MANUAL_DISPATCH_CONTEXT;
  validateOnly?: boolean;
  submissionOnly?: boolean;
}

/** Validates one Outbox row before dispatching or submission-only processing. */
async function processPendingBlockchainEvent(
  eventId: string,
  options?: DispatchPendingBlockchainEventOptions,
): Promise<Response> {
  if (!isBlockchainWriteEnabled()) {
    const disabledResult = {
      status: "disabled",
      processed: 0,
      confirmed: 0,
      skipped: 0,
      failed: 0,
      unknown: 0,
    };
    return options?.submissionOnly
      ? ok({ ...disabledResult, submitted: 0 })
      : ok(disabledResult);
  }

  const supabase = getSupabaseServiceClient();
  const initialLoad = await loadEvent(supabase, eventId);
  if (initialLoad.error) {
    console.error("Loading requested pending Blockchain event failed", {
      eventId,
      error: initialLoad.error,
    });
    return fail("Không thể tải Blockchain event được yêu cầu.", 500);
  }
  if (!initialLoad.event) {
    return fail("Không tìm thấy Blockchain event.", 404);
  }

  return withOrderDispatchLock(initialLoad.event.order_id, async () => {
    if (!options?.validateOnly) {
      try {
        await preflightBlockchainWrite();
      } catch (preflightError) {
        console.error("Blockchain dispatch preflight failed", {
          eventId,
          orderId: initialLoad.event?.order_id,
          preflightError,
        });
        return fail("Không thể xác minh Polygon Amoy hoặc DeliveryTracking contract.", 503);
      }
    }

    const targetLoad = await loadEvent(supabase, eventId);
    if (targetLoad.error) {
      console.error("Reloading requested pending Blockchain event failed", {
        eventId,
        error: targetLoad.error,
      });
      return fail("Không thể tải Blockchain event được yêu cầu.", 500);
    }
    const event = targetLoad.event;
    if (!event) return fail("Không tìm thấy Blockchain event.", 404);

    if (
      event.tx_status !== BlockchainTransactionStatus.PENDING
      || event.transaction_hash !== null
    ) {
      return fail("Blockchain event không ở trạng thái pending đủ điều kiện dispatch.", 409);
    }

    const eventDataHash = event.event_data_hash;
    if (typeof eventDataHash !== "string" || !BYTES32_PATTERN.test(eventDataHash)) {
      return fail("Blockchain event thiếu event_data_hash hợp lệ.", 409);
    }

    try {
      await verifyAndRecordBlockchainEventIntegrity(
        event.id,
        event.event_payload,
        eventDataHash,
      );
    } catch (integrityError) {
      if (integrityError instanceof BlockchainEventIntegrityError) {
        console.error("Blockchain event integrity verification failed", {
          eventId: event.id,
          reason: integrityError.reason,
        });
        return fail(integrityError.message, 422);
      }
      console.error("Recording Blockchain event integrity check failed", {
        eventId: event.id,
        integrityError,
      });
      return fail("Không thể lưu hoặc kiểm tra lỗi integrity của Blockchain event.", 500);
    }

    const trackingCode = getTrackingCode(event);
    const eventType = event.event_type as (typeof BlockchainEventType)[keyof typeof BlockchainEventType];
    if (
      !trackingCode
      || trackingCode.length > 64
      || !Object.values(BlockchainEventType).includes(eventType)
      || !event.performed_by
      || !UUID_SCHEMA.safeParse(event.performed_by).success
      || !UUID_SCHEMA.safeParse(event.id).success
    ) {
      return fail("Blockchain event thiếu dữ liệu hợp lệ để dispatch.", 409);
    }

    try {
      actorAddressForUser(event.performed_by);
      onChainEventIdFromDatabaseUuid(event.id);
    } catch (validationError) {
      console.error("Requested Blockchain event mapping validation failed", {
        eventId: event.id,
        validationError,
      });
      return fail("Blockchain event có dữ liệu mapping không hợp lệ.", 409);
    }

    const { data: orderEvents, error: orderEventsError } = await supabase
      .from("blockchain_events")
      .select(
        "id, order_id, event_type, event_data_hash, event_payload, performed_by, tx_status, transaction_hash, delivery_event_id",
      )
      .eq("order_id", event.order_id);
    if (orderEventsError) {
      console.error("Loading Blockchain event order history failed", {
        eventId: event.id,
        orderId: event.order_id,
        error: orderEventsError,
      });
      return fail("Không thể kiểm tra thứ tự Blockchain events.", 500);
    }

    const { data: deliveryEvents, error: deliveryEventsError } = await supabase
      .from("delivery_events")
      .select("id, delivery_id, event_time, idempotency_result")
      .eq("order_id", event.order_id);
    if (deliveryEventsError) {
      console.error("Loading delivery event order history failed", {
        eventId: event.id,
        orderId: event.order_id,
        error: deliveryEventsError,
      });
      return fail("Không thể xác định phạm vi Blockchain events bắt buộc.", 500);
    }

    const { data: receiverDeliveryRows, error: receiverDeliveriesError } = await supabase
      .from("deliveries")
      .select("id, order_id, received_at, shipment_leg_id, shipment_legs(order_id, leg_type, sequence_no, is_return)")
      .eq("order_id", event.order_id)
      .not("received_at", "is", null);
    if (receiverDeliveriesError) {
      console.error("Loading receiver-confirmation sources failed", {
        eventId: event.id,
        orderId: event.order_id,
        error: receiverDeliveriesError,
      });
      return fail("Không thể kiểm tra nguồn xác nhận nhận hàng.", 500);
    }

    const { data: warehouseEventRows, error: warehouseEventsError } = await supabase
      .from("warehouse_events")
      .select("id, order_id, shipment_leg_id, event_type, event_time, shipment_legs(order_id, leg_type, sequence_no, is_return)")
      .eq("order_id", event.order_id);
    if (warehouseEventsError) {
      console.error("Loading warehouse event order history failed", {
        eventId: event.id,
        orderId: event.order_id,
        error: warehouseEventsError,
      });
      return fail("Không thể xác định phạm vi warehouse events.", 500);
    }

    const blockchainEvents = (orderEvents ?? []) as BlockchainEventRow[];

    const mandatoryDeliveryEvents = (deliveryEvents ?? []) as BusinessEventReference[];
    if (mandatoryDeliveryEvents.some((candidate) => !getMandatoryChainEventType(candidate))) {
      return fail("Delivery event thiếu hoặc sai chain_event_type.", 409);
    }

    for (const candidate of blockchainEvents) {
      if (
        candidate.tx_status === BlockchainTransactionStatus.CONFIRMED
        && (typeof candidate.transaction_hash !== "string" || candidate.transaction_hash.trim() === "")
      ) {
        return fail("Blockchain event confirmed nhưng thiếu transaction hash.", 409);
      }
    }

    const warehouseEvents = (warehouseEventRows ?? []) as WarehouseEventReference[];
    const deliveryEventById = new Map(
      mandatoryDeliveryEvents.map((candidate) => [candidate.id, candidate]),
    );
    const warehouseEventById = new Map(
      warehouseEvents.map((candidate) => [candidate.id, candidate]),
    );
    const receiverDeliveries = (receiverDeliveryRows ?? []) as ReceiverDeliveryReference[];
    const receiverDeliveryById = new Map(
      receiverDeliveries.map((delivery) => [delivery.id.toLowerCase(), delivery]),
    );
    const blockchainByDeliveryEventId = new Map<string, BlockchainEventRow>();
    const blockchainByWarehouseEventId = new Map<string, BlockchainEventRow>();
    const blockchainByReceiverDeliveryId = new Map<string, BlockchainEventRow>();
    let orderCreatedBlockchainEvent: BlockchainEventRow | null = null;
    // Mốc cấp đơn (hủy đơn, điều chỉnh dữ liệu): không có delivery/warehouse event nguồn nên không nằm trong timeline.
    const orderLevelEventIds = new Set<string>();

    for (const candidate of blockchainEvents) {
      if (!isRecord(candidate.event_payload)) {
        return fail("Blockchain event có payload không hợp lệ để xác định nguồn.", 409);
      }

      if (candidate.event_type === BlockchainEventType.ORDER_CREATED) {
        const trackingCode = getTrackingCode(event);
        if (
          candidate.delivery_event_id
          || orderCreatedBlockchainEvent
          || !candidate.event_data_hash
          || !BYTES32_PATTERN.test(candidate.event_data_hash)
          || !candidate.performed_by
          || !UUID_SCHEMA.safeParse(candidate.performed_by).success
          || typeof candidate.event_payload.orderId !== "string"
          || candidate.event_payload.orderId.toLowerCase() !== event.order_id.toLowerCase()
          || candidate.event_payload.trackingCode !== trackingCode
          || candidate.event_payload.eventType !== BlockchainEventType.ORDER_CREATED
          || typeof candidate.event_payload.performedBy !== "string"
          || candidate.event_payload.performedBy.toLowerCase() !== candidate.performed_by.toLowerCase()
        ) {
          return fail("ORDER_CREATED Blockchain event không liên kết hợp lệ với order.", 409);
        }
        orderCreatedBlockchainEvent = candidate;
        continue;
      }

      if (candidate.event_type === BlockchainEventType.RECEIVER_CONFIRMED) {
        const payloadDeliveryId = candidate.event_payload.deliveryId;
        const deliveryId = typeof payloadDeliveryId === "string"
          ? payloadDeliveryId.toLowerCase()
          : null;
        const receiverDelivery = deliveryId
          ? receiverDeliveryById.get(deliveryId)
          : null;
        const receiverLeg = receiverDelivery ? getDeliveryLeg(receiverDelivery) : null;
        const payloadConfirmedAt = candidate.event_payload.confirmedAt;
        const confirmedAtMicros = typeof payloadConfirmedAt === "string"
          ? getEventTimeMicros(payloadConfirmedAt)
          : null;
        const receivedAtMicros = receiverDelivery?.received_at
          ? getEventTimeMicros(receiverDelivery.received_at)
          : null;
        const payloadOrderId = candidate.event_payload.orderId;
        const payloadPerformer = candidate.event_payload.performedBy;
        const payloadNote = candidate.event_payload.note;

        if (
          candidate.delivery_event_id
          || !deliveryId
          || !UUID_SCHEMA.safeParse(deliveryId).success
          || !receiverDelivery
          || receiverDelivery.order_id.toLowerCase() !== event.order_id.toLowerCase()
          || !receiverDelivery.received_at
          || !receiverDelivery.shipment_leg_id
          || !receiverLeg
          || receiverLeg.order_id.toLowerCase() !== event.order_id.toLowerCase()
          || receiverLeg.leg_type !== ShipmentLegType.LAST_MILE
          || receiverLeg.is_return
          || getOrderStatusCode(event) !== OrderStatusCode.DELIVERED
          || confirmedAtMicros === null
          || receivedAtMicros === null
          || confirmedAtMicros !== receivedAtMicros
          || typeof payloadOrderId !== "string"
          || payloadOrderId.toLowerCase() !== event.order_id.toLowerCase()
          || candidate.event_payload.trackingCode !== trackingCode
          || candidate.event_payload.eventType !== BlockchainEventType.RECEIVER_CONFIRMED
          || !candidate.performed_by
          || !UUID_SCHEMA.safeParse(candidate.performed_by).success
          || typeof payloadPerformer !== "string"
          || payloadPerformer.toLowerCase() !== candidate.performed_by?.toLowerCase()
          || (payloadNote !== null && typeof payloadNote !== "string")
          || (typeof payloadNote === "string"
            && (payloadNote.length > 500 || payloadNote.trim() !== payloadNote))
        ) {
          return fail("RECEIVER_CONFIRMED Blockchain event không liên kết hợp lệ với xác nhận nhận hàng.", 409);
        }

        if (blockchainByReceiverDeliveryId.has(deliveryId)) {
          return fail("Có nhiều RECEIVER_CONFIRMED Blockchain outbox cho cùng một delivery.", 409);
        }
        blockchainByReceiverDeliveryId.set(deliveryId, candidate);
        continue;
      }

      if (
        candidate.event_type === BlockchainEventType.CANCELLED
        || candidate.event_type === BlockchainEventType.DATA_CORRECTED
      ) {
        const trackingCode = getTrackingCode(event);
        if (
          candidate.delivery_event_id
          || !candidate.event_data_hash
          || !BYTES32_PATTERN.test(candidate.event_data_hash)
          || !candidate.performed_by
          || !UUID_SCHEMA.safeParse(candidate.performed_by).success
          || typeof candidate.event_payload.orderId !== "string"
          || candidate.event_payload.orderId.toLowerCase() !== event.order_id.toLowerCase()
          || candidate.event_payload.trackingCode !== trackingCode
          || candidate.event_payload.eventType !== candidate.event_type
          || typeof candidate.event_payload.performedBy !== "string"
          || candidate.event_payload.performedBy.toLowerCase() !== candidate.performed_by.toLowerCase()
        ) {
          return fail(`${candidate.event_type} Blockchain event không liên kết hợp lệ với order.`, 409);
        }
        orderLevelEventIds.add(candidate.id);
        continue;
      }

      if (candidate.delivery_event_id) {
        const deliveryReference = deliveryEventById.get(candidate.delivery_event_id);
        const expectedEventType = deliveryReference
          ? getMandatoryChainEventType(deliveryReference)
          : null;
        if (!deliveryReference || !expectedEventType || expectedEventType !== candidate.event_type) {
          return fail("Blockchain event không liên kết hợp lệ với delivery event.", 409);
        }
        if (blockchainByDeliveryEventId.has(candidate.delivery_event_id)) {
          return fail("Có nhiều Blockchain outbox cho cùng một delivery event.", 409);
        }
        blockchainByDeliveryEventId.set(candidate.delivery_event_id, candidate);
        continue;
      }

      const warehouseEventId = getWarehouseEventId(candidate);
      const warehouseReference = warehouseEventId
        ? warehouseEventById.get(warehouseEventId)
        : null;
      const warehouseLeg = warehouseReference ? getWarehouseLeg(warehouseReference) : null;
      const payloadShipmentLegId = candidate.event_payload.shipmentLegId;
      const payloadWarehouseEventType = candidate.event_payload.warehouseEventType;
      const expectedEventType = warehouseReference
        ? getWarehouseBlockchainEventType(warehouseReference)
        : null;
      if (
        !warehouseEventId
        || !warehouseReference
        || warehouseReference.order_id !== event.order_id
        || !warehouseLeg
        || warehouseLeg.order_id !== event.order_id
        || payloadShipmentLegId !== warehouseReference.shipment_leg_id
        || payloadWarehouseEventType !== warehouseReference.event_type
        || !expectedEventType
        || expectedEventType !== candidate.event_type
      ) {
        return fail("Blockchain event không liên kết hợp lệ với warehouse event.", 409);
      }
      if (blockchainByWarehouseEventId.has(warehouseEventId)) {
        return fail("Có nhiều Blockchain outbox cho cùng một warehouse event.", 409);
      }
      blockchainByWarehouseEventId.set(warehouseEventId, candidate);
    }

    const orderCreatedOutboxRequired = getOrderCreatedOutboxRequired(event);
    if (orderCreatedOutboxRequired === null) {
      return fail("Không xác định được nghĩa vụ ORDER_CREATED Blockchain của order.", 409);
    }
    if (orderCreatedOutboxRequired && !orderCreatedBlockchainEvent) {
      return fail("Order bắt buộc có ORDER_CREATED Blockchain Outbox nhưng hiện đang thiếu.", 409);
    }

    const businessEvents: BusinessOrderEvent[] = mandatoryDeliveryEvents.map((deliveryEvent) => ({
      sourceId: deliveryEvent.id,
      sourceType: "delivery",
      eventType: getMandatoryChainEventType(deliveryEvent) as string,
      eventTime: deliveryEvent.event_time,
      blockchainEvent: blockchainByDeliveryEventId.get(deliveryEvent.id) ?? null,
    }));

    for (const warehouseEvent of warehouseEvents) {
      const warehouseLeg = getWarehouseLeg(warehouseEvent);
      const eventType = getWarehouseBlockchainEventType(warehouseEvent);
      if (
        warehouseEvent.event_type === WarehouseEventType.INBOUND
        || (warehouseEvent.event_type === WarehouseEventType.OUTBOUND
          && warehouseLeg?.leg_type === ShipmentLegType.TRANSFER)
      ) {
        if (!warehouseLeg || warehouseLeg.order_id !== event.order_id || !eventType) {
          return fail("Warehouse event thiếu liên kết shipment leg hợp lệ.", 409);
        }
        // Khi không neo mốc kho, chỉ giữ các mốc kho đã có Outbox đã confirmed (hoặc chính event đang dispatch)
        // để các mốc kho chưa bao giờ được neo không chặn thứ tự của những event khác.
        if (!isWarehouseAnchoringEnabled()) {
          const warehouseOutbox = blockchainByWarehouseEventId.get(warehouseEvent.id);
          const keep = warehouseOutbox
            && (warehouseOutbox.id === event.id
              || warehouseOutbox.tx_status === BlockchainTransactionStatus.CONFIRMED);
          if (!keep) continue;
        }
        businessEvents.push({
          sourceId: warehouseEvent.id,
          sourceType: "warehouse",
          eventType,
          eventTime: warehouseEvent.event_time,
          blockchainEvent: blockchainByWarehouseEventId.get(warehouseEvent.id) ?? null,
        });
      }
    }

    for (const delivery of receiverDeliveries) {
      const deliveryLeg = getDeliveryLeg(delivery);
      if (
        !deliveryLeg
        || deliveryLeg.order_id.toLowerCase() !== event.order_id.toLowerCase()
        || deliveryLeg.leg_type !== ShipmentLegType.LAST_MILE
        || deliveryLeg.is_return
      ) {
        continue;
      }
      const receivedAt = delivery.received_at;
      if (!receivedAt || getEventTimeMicros(receivedAt) === null) {
        return fail("received_at của xác nhận nhận hàng không hợp lệ.", 409);
      }

      businessEvents.push({
        sourceId: `receiver:${delivery.id.toLowerCase()}`,
        sourceType: "receiver",
        eventType: BlockchainEventType.RECEIVER_CONFIRMED,
        eventTime: receivedAt,
        blockchainEvent: blockchainByReceiverDeliveryId.get(delivery.id.toLowerCase()) ?? null,
      });
    }

    const orderCreatedEvent = orderCreatedBlockchainEvent;
    if (orderCreatedEvent) {
      const orderCreatedAt = getOrderCreatedAt(event);
      if (!orderCreatedAt || getEventTimeMicros(orderCreatedAt) === null) {
        return fail("created_at của order không hợp lệ để xác định thứ tự Blockchain events.", 409);
      }

      businessEvents.unshift({
        sourceId: `order:${event.order_id}`,
        sourceType: "order",
        eventType: BlockchainEventType.ORDER_CREATED,
        eventTime: orderCreatedAt,
        blockchainEvent: orderCreatedEvent,
      });
    }

    if (orderLevelEventIds.has(event.id)) {
      // Mốc cấp đơn không nằm trong timeline giao nhận; chỉ cần mốc ORDER_CREATED (nếu có) đã lên chain trước.
      const created = orderCreatedBlockchainEvent as BlockchainEventRow | null;
      if (
        created
        && (created.tx_status !== BlockchainTransactionStatus.CONFIRMED
          || typeof created.transaction_hash !== "string"
          || created.transaction_hash.trim() === "")
      ) {
        return fail("Blockchain event trước đó của order chưa confirmed.", 409);
      }
    } else {
      const targetBusinessEvent = businessEvents.find(
        (candidate) => candidate.blockchainEvent?.id === event.id,
      );
      if (!targetBusinessEvent) {
        return fail("Không xác định được vị trí Blockchain event trong timeline nghiệp vụ.", 409);
      }

      const targetTime = getEventTimeMicros(targetBusinessEvent.eventTime);
      if (targetTime === null) {
        return fail("event_time của Blockchain event không hợp lệ.", 409);
      }

      if (targetBusinessEvent.sourceType === "receiver") {
        const receiverDeliveryId = targetBusinessEvent.sourceId.slice("receiver:".length);
        const deliveredEvent = mandatoryDeliveryEvents.find((candidate) =>
          candidate.delivery_id.toLowerCase() === receiverDeliveryId
          && getMandatoryChainEventType(candidate) === BlockchainEventType.DELIVERED
        );
        const deliveredBlockchainEvent = deliveredEvent
          ? blockchainByDeliveryEventId.get(deliveredEvent.id)
          : null;
        const deliveredAt = deliveredEvent
          ? getEventTimeMicros(deliveredEvent.event_time)
          : null;
        if (
          !deliveredEvent
          || !deliveredBlockchainEvent
          || deliveredBlockchainEvent.tx_status !== BlockchainTransactionStatus.CONFIRMED
          || typeof deliveredBlockchainEvent.transaction_hash !== "string"
          || deliveredBlockchainEvent.transaction_hash.trim() === ""
          || deliveredAt === null
          || deliveredAt >= targetTime
        ) {
          return fail("RECEIVER_CONFIRMED yêu cầu event DELIVERED trước đó đã confirmed.", 409);
        }
      }

      for (const candidate of businessEvents) {
        const candidateTime = getEventTimeMicros(candidate.eventTime);
        if (candidateTime === null) {
          return fail("Không thể xác định thứ tự vì event_time không hợp lệ.", 409);
        }
        if (
          candidate.sourceId !== targetBusinessEvent.sourceId
          && candidate.sourceType !== "order"
          && targetBusinessEvent.sourceType !== "order"
          && candidateTime === targetTime
        ) {
          return fail("Không thể xác định thứ tự nghiệp vụ vì event_time bị trùng.", 409);
        }
      }

      // Ghi muộn: admin đã chấp nhận ghi mốc cũ sau các mốc đã lên chain. Thời gian thật vẫn nằm trong payload đã băm.
      // Các kiểm tra tính toàn vẹn khác (hash, nguồn dữ liệu, liên kết) vẫn áp dụng đầy đủ.
      const enforceOrdering = event.late_anchor !== true;

      const laterConfirmedEvent = enforceOrdering ? businessEvents.find((candidate) => {
        const candidateTime = getEventTimeMicros(candidate.eventTime);
        const isAfterTarget = targetBusinessEvent.sourceType === "order"
          ? candidate.sourceType !== "order"
          : candidate.sourceType !== "order" && candidateTime !== null && candidateTime > targetTime;
        return isAfterTarget
          && candidate.blockchainEvent?.tx_status === BlockchainTransactionStatus.CONFIRMED
          && typeof candidate.blockchainEvent.transaction_hash === "string"
          && candidate.blockchainEvent.transaction_hash.trim() !== "";
      }) : undefined;
      if (laterConfirmedEvent) {
        return fail("Blockchain event mục tiêu cũ hơn event đã confirmed.", 409);
      }

      const previousEvent = enforceOrdering ? businessEvents.find((candidate) => {
        const candidateTime = getEventTimeMicros(candidate.eventTime);
        const isBeforeTarget = candidate.sourceType === "order"
          ? targetBusinessEvent.sourceType !== "order"
          : targetBusinessEvent.sourceType !== "order"
            && candidateTime !== null
            && candidateTime < targetTime;
        return isBeforeTarget
          && (
            !candidate.blockchainEvent
            || candidate.blockchainEvent.tx_status !== BlockchainTransactionStatus.CONFIRMED
            || !candidate.blockchainEvent.transaction_hash
          );
      }) : undefined;
      if (previousEvent) {
        return fail("Blockchain event trước đó của order chưa confirmed.", 409);
      }
    }

    if (options?.validateOnly) {
      return ok({ status: "eligible" });
    }

    const summary: DispatchSummary = {
      processed: 1,
      confirmed: 0,
      submitted: 0,
      skipped: 0,
      failed: 0,
      unknown: 0,
    };

    try {
      const outcome = await dispatchBlockchainEvent(
        {
          eventId: event.id,
          trackingCode,
          eventType,
          performedBy: event.performed_by,
          eventDataHash,
        },
        {
          waitForCompletion: true,
          authorization: options?.authorization,
          submissionOnly: options?.submissionOnly,
        },
      );
      if (typeof outcome === "boolean") {
        summary.skipped += 1;
      } else {
        incrementOutcome(summary, outcome);
      }
    } catch (dispatchError) {
      if (dispatchError instanceof BlockchainEventIntegrityError) {
        console.error("Blockchain dispatch boundary rejected event integrity", {
          eventId: event.id,
          reason: dispatchError.reason,
        });
        return fail(dispatchError.message, 422);
      }
      console.error("Requested Blockchain event dispatch failed", {
        eventId: event.id,
        dispatchError,
      });
      summary.unknown += 1;
    }

    return ok({
      status: "processed",
      processed: summary.processed,
      confirmed: summary.confirmed,
      ...(options?.submissionOnly ? { submitted: summary.submitted } : {}),
      skipped: summary.skipped,
      failed: summary.failed,
      unknown: summary.unknown,
    });
  });
}

/** Điểm vào để gửi một sự kiện đang chờ sau khi đủ điều kiện. */
export function dispatchPendingBlockchainEvent(
  eventId: string,
  options?: DispatchPendingBlockchainEventOptions,
): Promise<Response> {
  return processPendingBlockchainEvent(eventId, options);
}

/** Validates the same source and timeline rules without preflight or dispatch side effects. */
export function validatePendingBlockchainEvent(eventId: string): Promise<Response> {
  return processPendingBlockchainEvent(eventId, { validateOnly: true });
}
