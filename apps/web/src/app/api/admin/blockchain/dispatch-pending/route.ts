import type { NextRequest } from "next/server";
import { z } from "zod";
import { BlockchainEventType, BlockchainTransactionStatus, RoleCode } from "@delivery/shared";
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
  performed_by: string | null;
  transaction_hash: string | null;
  tx_status: string;
  delivery_event_id: string | null;
  delivery_events: BusinessEventReference | BusinessEventReference[] | null;
  orders: { tracking_code: string } | { tracking_code: string }[] | null;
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

function getBusinessEventReference(event: BlockchainEventRow): BusinessEventReference | null {
  if (!event.delivery_event_id || !event.delivery_events) return null;
  if (Array.isArray(event.delivery_events)) return event.delivery_events[0] ?? null;
  return event.delivery_events;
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
      "id, order_id, event_type, event_data_hash, performed_by, transaction_hash, tx_status, delivery_event_id, delivery_events(id, event_time, idempotency_result), orders(tracking_code)",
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

  try {
    await preflightBlockchainWrite();
  } catch (preflightError) {
    console.error("Blockchain dispatch preflight failed", { preflightError });
    return fail("Không thể xác minh Polygon Amoy hoặc DeliveryTracking contract.", 503);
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
        "id, order_id, tx_status, transaction_hash, delivery_event_id",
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

    const blockchainEvents = (orderEvents ?? []) as BlockchainEventRow[];
    if (blockchainEvents.some((candidate) => !candidate.delivery_event_id)) {
      return fail("Order có Blockchain event không liên kết được với delivery event.", 409);
    }

    const targetReference = getBusinessEventReference(event);
    if (!targetReference || !getMandatoryChainEventType(targetReference)) {
      return fail("Không xác định được event này có bắt buộc ghi Blockchain hay không.", 409);
    }

    const mandatoryDeliveryEvents = (deliveryEvents ?? []) as BusinessEventReference[];
    if (mandatoryDeliveryEvents.some((candidate) => !getMandatoryChainEventType(candidate))) {
      return fail("Không xác định được phạm vi event bắt buộc ghi Blockchain của order.", 409);
    }

    const targetDeliveryEventId = event.delivery_event_id;
    const targetDeliveryEvent = mandatoryDeliveryEvents.find(
      (candidate) => candidate.id === targetDeliveryEventId,
    );
    if (!targetDeliveryEvent) {
      return fail("Không xác định được vị trí Blockchain event trong order.", 409);
    }

    const targetTime = new Date(targetDeliveryEvent.event_time).getTime();
    if (!Number.isFinite(targetTime)) {
      return fail("event_time của Blockchain event không hợp lệ.", 409);
    }

    const earlierEvents = mandatoryDeliveryEvents.filter((candidate) => {
      const candidateTime = new Date(candidate.event_time).getTime();
      if (!Number.isFinite(candidateTime)) return true;
      if (candidateTime === targetTime && candidate.id !== targetDeliveryEvent.id) return true;
      return candidateTime < targetTime;
    });
    if (earlierEvents.some((candidate) => new Date(candidate.event_time).getTime() === targetTime)) {
      return fail("Không thể xác định thứ tự nghiệp vụ vì event_time bị trùng.", 409);
    }

    const blockchainByDeliveryEventId = new Map(
      blockchainEvents.map((candidate) => [candidate.delivery_event_id, candidate]),
    );
    const previousEvent = earlierEvents.find((candidate) => {
      const blockchainEvent = blockchainByDeliveryEventId.get(candidate.id);
      return (
        !blockchainEvent
        || blockchainEvent.tx_status !== BlockchainTransactionStatus.CONFIRMED
        || !blockchainEvent.transaction_hash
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
