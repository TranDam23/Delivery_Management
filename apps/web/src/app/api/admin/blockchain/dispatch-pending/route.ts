import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  BlockchainEventType,
  BlockchainTransactionStatus,
  RoleCode,
  ShipmentLegType,
  WarehouseEventType,
} from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import {
  actorAddressForUser,
  onChainEventIdFromDatabaseUuid,
} from "@/lib/blockchain/record-event";
import {
  dispatchBlockchainEvent,
  MANUAL_DISPATCH_CONTEXT,
  isBlockchainWriteEnabled,
  type DispatchBlockchainEventOutcome,
} from "@/lib/blockchain/queue-event";
import { preflightBlockchainWrite } from "@/lib/blockchain/provider";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

const BYTES32_PATTERN = /^0x[0-9a-f]{64}$/i;
const UUID_SCHEMA = z.string().uuid();
const REQUEST_SCHEMA = z.object({ eventId: UUID_SCHEMA });

interface BusinessEventReference {
  id: string;
  event_time: string;
  idempotency_result: unknown;
}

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
  delivery_events: BusinessEventReference | BusinessEventReference[] | null;
  orders: { tracking_code: string } | { tracking_code: string }[] | null;
}

interface ShipmentLegReference {
  order_id: string;
  leg_type: string;
  sequence_no: number;
  is_return: boolean;
}

interface WarehouseEventReference {
  id: string;
  order_id: string;
  shipment_leg_id: string;
  event_type: string;
  event_time: string;
  shipment_legs: ShipmentLegReference | ShipmentLegReference[] | null;
}

interface BusinessOrderEvent {
  sourceId: string;
  sourceType: "delivery" | "warehouse";
  eventType: string;
  eventTime: string;
  blockchainEvent: BlockchainEventRow | null;
}

interface DispatchSummary {
  processed: number;
  confirmed: number;
  skipped: number;
  failed: number;
  unknown: number;
}

const orderDispatchLocks = new Map<string, Promise<void>>();

function incrementOutcome(summary: DispatchSummary, outcome: DispatchBlockchainEventOutcome) {
  summary[outcome] += 1;
}

function getTrackingCode(event: BlockchainEventRow): string | null {
  if (Array.isArray(event.orders)) return event.orders[0]?.tracking_code ?? null;
  return event.orders?.tracking_code ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getWarehouseLeg(
  event: WarehouseEventReference,
): ShipmentLegReference | null {
  if (!event.shipment_legs) return null;
  return Array.isArray(event.shipment_legs)
    ? event.shipment_legs[0] ?? null
    : event.shipment_legs;
}

function getWarehouseBlockchainEventType(event: WarehouseEventReference): BlockchainEventType | null {
  const leg = getWarehouseLeg(event);
  if (!leg) return null;
  if (event.event_type === WarehouseEventType.INBOUND) return BlockchainEventType.IN_WAREHOUSE;
  if (event.event_type === WarehouseEventType.OUTBOUND && leg.leg_type === ShipmentLegType.TRANSFER) {
    return BlockchainEventType.IN_TRANSIT;
  }
  return null;
}

function getWarehouseEventId(event: BlockchainEventRow): string | null {
  if (!isRecord(event.event_payload)) return null;
  const warehouseEventId = event.event_payload.warehouseEventId;
  return typeof warehouseEventId === "string" && UUID_SCHEMA.safeParse(warehouseEventId).success
    ? warehouseEventId
    : null;
}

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

async function loadEvent(
  supabase: ReturnType<typeof getSupabaseServiceClient>,
  eventId: string,
): Promise<{ event: BlockchainEventRow | null; error: unknown }> {
  const { data, error } = await supabase
    .from("blockchain_events")
    .select(
      "id, order_id, event_type, event_data_hash, event_payload, performed_by, transaction_hash, tx_status, delivery_event_id, delivery_events(id, event_time, idempotency_result), orders(tracking_code)",
    )
    .eq("id", eventId)
    .maybeSingle();
  return { event: data as BlockchainEventRow | null, error };
}

/**
 * POST /api/admin/blockchain/dispatch-pending
 *
 * Manually dispatches one materialized blockchain outbox row selected by eventId.
 * This endpoint is intentionally not called by delivery-event creation.
 */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("Request body không hợp lệ.", 400);
  }
  const parsedBody = REQUEST_SCHEMA.safeParse(body);
  if (!parsedBody.success) {
    return fail("eventId phải là UUID hợp lệ.", 400);
  }

  if (!isBlockchainWriteEnabled()) {
    return ok({
      status: "disabled",
      processed: 0,
      confirmed: 0,
      skipped: 0,
      failed: 0,
      unknown: 0,
    });
  }

  const supabase = getSupabaseServiceClient();
  const initialLoad = await loadEvent(supabase, parsedBody.data.eventId);
  if (initialLoad.error) {
    console.error("Loading requested pending Blockchain event failed", {
      eventId: parsedBody.data.eventId,
      error: initialLoad.error,
    });
    return fail("Không thể tải Blockchain event được yêu cầu.", 500);
  }
  if (!initialLoad.event) {
    return fail("Không tìm thấy Blockchain event.", 404);
  }

  return withOrderDispatchLock(initialLoad.event.order_id, async () => {
    try {
      await preflightBlockchainWrite();
    } catch (preflightError) {
      console.error("Blockchain dispatch preflight failed", {
        eventId: parsedBody.data.eventId,
        orderId: initialLoad.event?.order_id,
        preflightError,
      });
      return fail("Không thể xác minh Polygon Amoy hoặc DeliveryTracking contract.", 503);
    }

    const targetLoad = await loadEvent(supabase, parsedBody.data.eventId);
    if (targetLoad.error) {
      console.error("Reloading requested pending Blockchain event failed", {
        eventId: parsedBody.data.eventId,
        error: targetLoad.error,
      });
      return fail("Không thể tải Blockchain event được yêu cầu.", 500);
    }
    const event = targetLoad.event;
    if (!event) return fail("Không tìm thấy Blockchain event.", 404);

    if (
      event.tx_status !== BlockchainTransactionStatus.PENDING
      || event.transaction_hash !== null
      || !event.event_data_hash
      || !BYTES32_PATTERN.test(event.event_data_hash)
    ) {
      return fail("Blockchain event không ở trạng thái pending đủ điều kiện dispatch.", 409);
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

    let performedByAddress: string;
    try {
      performedByAddress = actorAddressForUser(event.performed_by);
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
      .select("id, event_time, idempotency_result")
      .eq("order_id", event.order_id);
    if (deliveryEventsError) {
      console.error("Loading delivery event order history failed", {
        eventId: event.id,
        orderId: event.order_id,
        error: deliveryEventsError,
      });
      return fail("Không thể xác định phạm vi Blockchain events bắt buộc.", 500);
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
    const blockchainByDeliveryEventId = new Map<string, BlockchainEventRow>();
    const blockchainByWarehouseEventId = new Map<string, BlockchainEventRow>();

    for (const candidate of blockchainEvents) {
      if (!isRecord(candidate.event_payload)) {
        return fail("Blockchain event có payload không hợp lệ để xác định nguồn.", 409);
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
        businessEvents.push({
          sourceId: warehouseEvent.id,
          sourceType: "warehouse",
          eventType,
          eventTime: warehouseEvent.event_time,
          blockchainEvent: blockchainByWarehouseEventId.get(warehouseEvent.id) ?? null,
        });
      }
    }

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

    for (const candidate of businessEvents) {
      const candidateTime = getEventTimeMicros(candidate.eventTime);
      if (candidateTime === null) {
        return fail("Không thể xác định thứ tự vì event_time không hợp lệ.", 409);
      }
      if (candidate.sourceId !== targetBusinessEvent.sourceId
        && candidateTime === targetTime) {
        return fail("Không thể xác định thứ tự nghiệp vụ vì event_time bị trùng.", 409);
      }
    }

    const laterConfirmedEvent = businessEvents.find((candidate) => {
      const candidateTime = getEventTimeMicros(candidate.eventTime);
      return candidateTime !== null
        && candidateTime > targetTime
        && candidate.blockchainEvent?.tx_status === BlockchainTransactionStatus.CONFIRMED
        && typeof candidate.blockchainEvent.transaction_hash === "string"
        && candidate.blockchainEvent.transaction_hash.trim() !== "";
    });
    if (laterConfirmedEvent) {
      return fail("Blockchain event mục tiêu cũ hơn event đã confirmed.", 409);
    }

    const previousEvent = businessEvents.find((candidate) => {
      const candidateTime = getEventTimeMicros(candidate.eventTime);
      return candidateTime !== null
        && candidateTime < targetTime
        && (
          !candidate.blockchainEvent
          || candidate.blockchainEvent.tx_status !== BlockchainTransactionStatus.CONFIRMED
          || !candidate.blockchainEvent.transaction_hash
        );
    });
    if (previousEvent) {
      return fail("Blockchain event trước đó của order chưa confirmed.", 409);
    }

    const summary: DispatchSummary = {
      processed: 1,
      confirmed: 0,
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
          eventDataHash: event.event_data_hash,
        },
        { waitForCompletion: true, authorization: MANUAL_DISPATCH_CONTEXT },
      );
      if (typeof outcome === "boolean") {
        summary.skipped += 1;
      } else {
        incrementOutcome(summary, outcome);
      }
    } catch (dispatchError) {
      console.error("Requested Blockchain event dispatch failed", {
        eventId: event.id,
        dispatchError,
      });
      summary.unknown += 1;
    }

    return ok({ status: "processed", ...summary });
  });
}
