// API /api/blockchain/verify/[trackingCode]: Xác minh công khai: so dữ liệu database với dữ liệu trên blockchain.

import type { NextRequest } from "next/server";
import { getAddress, isAddress } from "ethers";
import { BlockchainEventType, BlockchainTransactionStatus } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import {
  getBlockchainReadOnlyContract,
  getBlockchainReadOnlyProvider,
} from "@/lib/blockchain/provider";
import {
  actorAddressForUser,
  hashEventPayload,
  onChainEventIdFromDatabaseUuid,
} from "@/lib/blockchain/record-event";
import { verifyDeliveryEventReceipt } from "@/lib/blockchain/verify-receipt";
import { ok, fail } from "@/lib/api-response";
import { takePublicLookupSlot } from "@/lib/public-lookup-limit";

/** Tham số trên đường dẫn API. */
interface RouteParams {
  params: Promise<{ trackingCode: string }>;
}

/** Sự kiện blockchain trong database. */
interface DbBlockchainEvent {
  id: string;
  order_id: string;
  event_type: string;
  event_data_hash: string | null;
  event_payload: unknown;
  performed_by: string | null;
  delivery_event_id: string | null;
  transaction_hash: string | null;
  block_number: number | null;
  tx_status: string;
  created_at: string;
}

/** Mốc giao hàng liên quan. */
interface DeliveryEventReference {
  id: string;
  idempotency_result: unknown;
}

/** Kết quả xác minh: khớp, sai lệch, đang chờ hoặc lỗi. */
type VerificationStatus = "MATCH" | "MISMATCH" | "PENDING" | "ERROR";

/** Sự kiện đọc từ hợp đồng. */
interface OnChainEvent {
  eventId: string;
  trackingCode: string;
  eventType: string;
  performedBy: string;
  eventDataHash: string;
  timestamp: number;
}

/** Kết quả xác minh một sự kiện. */
interface VerificationEvent {
  event_id: string;
  event_type: string | null;
  event_data_hash: string | null;
  transaction_hash: string | null;
  block_number: number | null;
  tx_status: string;
  created_at: string | null;
  status: VerificationStatus;
  reason: string | null;
  payload_hash_matches: boolean | null;
  metadata_matches: boolean | null;
  on_chain: boolean;
  receipt_verified: boolean | null;
  chain_event_type_matches: boolean | null;
}

/** Kiểm tra giá trị là object thường. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** So sánh hai địa chỉ ví. */
function addressesEqual(left: string, right: string): boolean {
  try {
    return getAddress(left) === getAddress(right);
  } catch {
    return false;
  }
}

/** Loại mốc bắt buộc ghi chain của một mốc giao hàng. */
function mandatoryChainEventType(event: DeliveryEventReference): string | null {
  if (!isRecord(event.idempotency_result)) return null;
  const chainEventType = event.idempotency_result.chain_event_type;
  return typeof chainEventType === "string"
    && Object.values(BlockchainEventType).includes(
      chainEventType as (typeof BlockchainEventType)[keyof typeof BlockchainEventType],
    )
    ? chainEventType
    : null;
}

/** Kiểm tra payload tạo đơn còn khớp đơn hiện tại. */
function orderCreatedPayloadMatches(
  event: DbBlockchainEvent,
  orderId: string,
  trackingCode: string,
  createdBy: string,
): boolean {
  if (!isRecord(event.event_payload)) return false;
  const payload = event.event_payload;
  return event.order_id.toLowerCase() === orderId.toLowerCase()
    && event.delivery_event_id === null
    && event.event_type === BlockchainEventType.ORDER_CREATED
    && payload.orderId === orderId
    && payload.trackingCode === trackingCode
    && payload.eventType === BlockchainEventType.ORDER_CREATED
    && typeof payload.performedBy === "string"
    && event.performed_by !== null
    && event.performed_by.toLowerCase() === createdBy.toLowerCase()
    && payload.performedBy.toLowerCase() === event.performed_by.toLowerCase();
}

/**
 * GET /api/blockchain/verify/:trackingCode — doi chieu du lieu Supabase voi
 * du lieu ghi tren smart contract DeliveryTracking de xac minh tinh toan
 * ven cua hanh trinh don hang (dung khi co tranh chap).
 *
 * Moi moc da confirmed duoc kiem tra 2 lop: payload luu trong DB bam lai
 * phai ra dung event_data_hash, va hash do phai ton tai tren chain.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const { trackingCode } = await params;
  if (!/^[A-Za-z0-9-]{8,40}$/.test(trackingCode)) return fail("Mã vận đơn không hợp lệ", 400);
  const slot = await takePublicLookupSlot(request);
  if (slot === "limited") return fail("Bạn tra cứu quá nhiều lần. Vui lòng thử lại sau ít phút.", 429);
  if (slot === "unavailable") return fail("Chưa thể đối chiếu Blockchain lúc này", 503);
  const supabase = getSupabaseServiceClient();

  const { data: order } = await supabase
    .from("orders")
    .select("id, created_by, order_created_outbox_required")
    .eq("tracking_code", trackingCode.toUpperCase())
    .maybeSingle();
  if (!order) return fail("Khong tim thay don hang", 404);
  const normalizedTrackingCode = trackingCode.toUpperCase();

  const { data: dbEventRows, error: dbError } = await supabase
    .from("blockchain_events")
    .select("id, order_id, event_type, event_data_hash, event_payload, performed_by, delivery_event_id, transaction_hash, block_number, tx_status, created_at")
    .eq("order_id", order.id)
    .order("created_at", { ascending: true });
  if (dbError) return fail(dbError.message, 500);
  const dbEvents = (dbEventRows ?? []) as DbBlockchainEvent[];

  const { data: deliveryEventRows, error: deliveryEventError } = await supabase
    .from("delivery_events")
    .select("id, idempotency_result")
    .eq("order_id", order.id);
  if (deliveryEventError) return fail(deliveryEventError.message, 500);
  /** Các mốc giao hàng bắt buộc phải có trên chain. */
  const mandatoryDeliveryEvents = (deliveryEventRows ?? [])
    .map((event) => event as DeliveryEventReference)
    .filter((event) => mandatoryChainEventType(event) !== null);
  const deliveryEventById = new Map(
    (deliveryEventRows ?? []).map((event) => [event.id, event as DeliveryEventReference]),
  );
  const undeterminedDeliveryEventCount = (deliveryEventRows ?? [])
    .filter((event) => mandatoryChainEventType(event as DeliveryEventReference) === null)
    .length;
  const outboxByDeliveryEventId = new Map(
    dbEvents
      .filter((event) => event.delivery_event_id)
      .map((event) => [event.delivery_event_id as string, event]),
  );

  try {
    const configuredContractAddress = process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS;
    if (!configuredContractAddress || !isAddress(configuredContractAddress)) {
      return fail("Địa chỉ DeliveryTracking contract không hợp lệ.", 503);
    }
    const contractAddress = getAddress(configuredContractAddress);
    const provider = getBlockchainReadOnlyProvider();
    const contract = getBlockchainReadOnlyContract();
    /** Sự kiện của đơn đọc từ hợp đồng. */
    const onChainEvents: OnChainEvent[] = (await contract.getEvents(normalizedTrackingCode)).map((e) => ({
      eventId: e.eventId.toLowerCase(),
      trackingCode: e.trackingCode,
      eventType: e.eventType,
      performedBy: e.performedBy,
      eventDataHash: e.eventDataHash.toLowerCase(),
      timestamp: Number(e.timestamp),
    }));

    const onChainEventIdCounts = new Map<string, number>();
    for (const event of onChainEvents) {
      onChainEventIdCounts.set(event.eventId, (onChainEventIdCounts.get(event.eventId) ?? 0) + 1);
    }
    const duplicateOnChainEventIds = new Set(
      [...onChainEventIdCounts.entries()]
        .filter(([, count]) => count > 1)
        .map(([eventId]) => eventId),
    );
    const onChainByEventId = new Map<string, OnChainEvent>();
    for (const event of onChainEvents) {
      if (!onChainByEventId.has(event.eventId)) {
        onChainByEventId.set(event.eventId, event);
      }
    }

    /** Xác minh một sự kiện: hash, receipt và dữ liệu trên chain. */
    const verifyEvent = async (event: DbBlockchainEvent): Promise<VerificationEvent> => {
      const base: Omit<
        VerificationEvent,
        "status" | "reason" | "payload_hash_matches" | "metadata_matches" | "on_chain"
        | "receipt_verified" | "chain_event_type_matches"
      > = {
        event_id: event.id,
        event_type: event.event_type,
        event_data_hash: event.event_data_hash,
        transaction_hash: event.transaction_hash,
        block_number: event.block_number,
        tx_status: event.tx_status,
        created_at: event.created_at,
      };

      if (!event.event_data_hash || !isRecord(event.event_payload) || !event.performed_by) {
        return {
          ...base,
          status: "ERROR" as const,
          reason: "Thiếu event_data_hash, event_payload hoặc performed_by để xác minh.",
          payload_hash_matches: false,
          metadata_matches: false,
          on_chain: false,
          receipt_verified: null,
          chain_event_type_matches: null,
        };
      }

      const deliveryEvent = event.delivery_event_id
        ? deliveryEventById.get(event.delivery_event_id)
        : null;
      const expectedChainEventType = deliveryEvent
        ? mandatoryChainEventType(deliveryEvent)
        : null;
      const chainEventTypeMatches = deliveryEvent && expectedChainEventType
        ? expectedChainEventType === event.event_type
        : null;
      if (event.delivery_event_id && !deliveryEvent) {
        return {
          ...base,
          status: "ERROR" as const,
          reason: "Không tìm thấy delivery event nguồn của Blockchain outbox.",
          payload_hash_matches: null,
          metadata_matches: false,
          on_chain: false,
          receipt_verified: null,
          chain_event_type_matches: null,
        };
      }

      const payloadHashMatches = hashEventPayload(event.event_payload).hash.toLowerCase()
        === event.event_data_hash.toLowerCase();
      if (!payloadHashMatches) {
        return {
          ...base,
          status: "MISMATCH" as const,
          reason: "Hash payload snapshot không khớp event_data_hash.",
          payload_hash_matches: false,
          metadata_matches: null,
          on_chain: false,
          receipt_verified: null,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }

      if (chainEventTypeMatches === false) {
        return {
          ...base,
          status: "MISMATCH" as const,
          reason: "chain_event_type không khớp event_type của Blockchain outbox.",
          payload_hash_matches: true,
          metadata_matches: false,
          on_chain: false,
          receipt_verified: null,
          chain_event_type_matches: false,
        };
      }

      if (
        event.event_type === BlockchainEventType.ORDER_CREATED
        && !orderCreatedPayloadMatches(event, order.id, normalizedTrackingCode, order.created_by)
      ) {
        return {
          ...base,
          status: "MISMATCH" as const,
          reason: "ORDER_CREATED payload không khớp order, trackingCode hoặc metadata của Outbox.",
          payload_hash_matches: true,
          metadata_matches: false,
          on_chain: false,
          receipt_verified: null,
          chain_event_type_matches: null,
        };
      }

      if (event.tx_status === BlockchainTransactionStatus.PENDING
        || event.tx_status === BlockchainTransactionStatus.SUBMITTING) {
        return {
          ...base,
          status: "PENDING" as const,
          reason: "Blockchain transaction chưa được xác nhận.",
          payload_hash_matches: true,
          metadata_matches: null,
          on_chain: false,
          receipt_verified: null,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }

      if (event.tx_status !== BlockchainTransactionStatus.CONFIRMED || !event.transaction_hash) {
        return {
          ...base,
          status: "ERROR" as const,
          reason: event.tx_status !== BlockchainTransactionStatus.CONFIRMED
            ? "Blockchain event không ở trạng thái confirmed."
            : "Blockchain event confirmed nhưng thiếu transaction hash.",
          payload_hash_matches: true,
          metadata_matches: false,
          on_chain: false,
          receipt_verified: null,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }

      let expectedEventId: string;
      let performedByAddress: string;
      try {
        expectedEventId = onChainEventIdFromDatabaseUuid(event.id).toLowerCase();
        performedByAddress = actorAddressForUser(event.performed_by);
      } catch {
        return {
          ...base,
          status: "ERROR" as const,
          reason: "Không thể chuẩn hóa eventId hoặc performedBy.",
          payload_hash_matches: true,
          metadata_matches: false,
          on_chain: false,
          receipt_verified: null,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }

      const onChain = onChainByEventId.get(expectedEventId);
      if (duplicateOnChainEventIds.has(expectedEventId)) {
        return {
          ...base,
          status: "MISMATCH" as const,
          reason: "Có nhiều Blockchain event trùng eventId.",
          payload_hash_matches: true,
          metadata_matches: false,
          on_chain: true,
          receipt_verified: null,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }
      const metadataMatches = Boolean(
        onChain
        && onChain.trackingCode === normalizedTrackingCode
        && onChain.eventType === event.event_type
        && onChain.eventDataHash === event.event_data_hash.toLowerCase()
        && addressesEqual(performedByAddress, onChain.performedBy ?? ""),
      );

      let receipt;
      try {
        receipt = await provider.getTransactionReceipt(event.transaction_hash);
      } catch {
        return {
          ...base,
          status: "ERROR" as const,
          reason: "Không thể đọc transaction receipt để xác minh.",
          payload_hash_matches: true,
          metadata_matches: metadataMatches,
          on_chain: Boolean(onChain),
          receipt_verified: false,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }

      if (!receipt) {
        return {
          ...base,
          status: "ERROR" as const,
          reason: "Transaction receipt chưa xuất hiện dù DB đang confirmed.",
          payload_hash_matches: true,
          metadata_matches: metadataMatches,
          on_chain: Boolean(onChain),
          receipt_verified: false,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }

      const receiptVerification = verifyDeliveryEventReceipt(receipt, {
        dbEventId: event.id,
        transactionHash: event.transaction_hash,
        trackingCode: normalizedTrackingCode,
        eventType: event.event_type,
        performedByAddress,
        eventDataHash: event.event_data_hash,
        contractAddress,
      });
      if (receiptVerification.status !== "verified") {
        return {
          ...base,
          status: "MISMATCH" as const,
          reason: "Transaction receipt không chứng minh đúng sự kiện DeliveryTracking.",
          payload_hash_matches: true,
          metadata_matches: metadataMatches,
          on_chain: Boolean(onChain),
          receipt_verified: false,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }

      if (!onChain) {
        return {
          ...base,
          status: "MISMATCH" as const,
          reason: "Không tìm thấy đúng eventId trên Blockchain.",
          payload_hash_matches: true,
          metadata_matches: false,
          on_chain: false,
          receipt_verified: true,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }

      if (!metadataMatches) {
        return {
          ...base,
          status: "MISMATCH" as const,
          reason: "Metadata hoặc eventDataHash không khớp Blockchain.",
          payload_hash_matches: true,
          metadata_matches: metadataMatches,
          on_chain: true,
          receipt_verified: true,
          chain_event_type_matches: chainEventTypeMatches,
        };
      }

      return {
        ...base,
        status: "MATCH" as const,
        reason: null,
        payload_hash_matches: true,
        metadata_matches: metadataMatches,
        on_chain: true,
        receipt_verified: true,
        chain_event_type_matches: chainEventTypeMatches,
      };
    };

    const events: VerificationEvent[] = [];
    for (const event of dbEvents) {
      events.push(await verifyEvent(event));
    }

    if (
      order.order_created_outbox_required
      && !dbEvents.some((event) => event.event_type === BlockchainEventType.ORDER_CREATED)
    ) {
      events.push({
        event_id: order.id,
        event_type: BlockchainEventType.ORDER_CREATED,
        event_data_hash: null,
        status: "ERROR",
        reason: "Đơn hàng bắt buộc có ORDER_CREATED nhưng thiếu Blockchain Outbox.",
        transaction_hash: null,
        block_number: null,
        tx_status: "missing_outbox",
        created_at: null,
        payload_hash_matches: false,
        metadata_matches: false,
        on_chain: false,
        receipt_verified: null,
        chain_event_type_matches: null,
      });
    }

    /** Mốc bắt buộc nhưng chưa vào hàng đợi. */
    const missingOutboxEvents = mandatoryDeliveryEvents
      .filter((event) => !outboxByDeliveryEventId.has(event.id))
      .map((event) => ({
        event_id: event.id,
        event_type: mandatoryChainEventType(event),
        event_data_hash: null,
        status: "ERROR" as const,
        reason: "Delivery event bắt buộc chưa có Blockchain outbox.",
        transaction_hash: null,
        block_number: null,
        tx_status: "missing_outbox",
        created_at: null,
        payload_hash_matches: false,
        metadata_matches: false,
        on_chain: false,
        receipt_verified: null,
        chain_event_type_matches: true,
      }));
    events.push(...missingOutboxEvents);

    const dbEventIds = new Set(
      dbEvents.map((event) => {
        try {
          return onChainEventIdFromDatabaseUuid(event.id).toLowerCase();
        } catch {
          return null;
        }
      }).filter((id): id is string => id !== null),
    );
    const unmatchedOnChainCount = onChainEvents.filter((event) => !dbEventIds.has(event.eventId)).length;
    const duplicateOnChainEventCount = duplicateOnChainEventIds.size;
    const status: VerificationStatus = events.length === 0 && onChainEvents.length === 0
      ? "ERROR"
      : events.some((event) => event.status === "ERROR")
        ? "ERROR"
        : duplicateOnChainEventCount > 0
          || unmatchedOnChainCount > 0
          || events.some((event) => event.status === "MISMATCH")
          ? "MISMATCH"
          : events.some((event) => event.status === "PENDING")
            ? "PENDING"
            : "MATCH";

    return ok({
      trackingCode: normalizedTrackingCode,
      status,
      scope: "snapshot_and_on_chain",
      dbEvents: events.map((event) => ({
        ...event,
        verified: event.status === "MATCH",
      })),
      onChainEvents: onChainEvents.map((event) => ({
        eventId: event.eventId,
        trackingCode: event.trackingCode,
        eventType: event.eventType,
        eventDataHash: event.eventDataHash,
        timestamp: event.timestamp,
      })),
      pendingCount: events.filter((event) => event.status === "PENDING").length,
      failedCount: events.filter((event) => event.tx_status === BlockchainTransactionStatus.FAILED).length,
      confirmedCount: dbEvents.filter((event) => event.tx_status === BlockchainTransactionStatus.CONFIRMED).length,
      matchedCount: events.filter((event) => event.status === "MATCH").length,
      unmatchedOnChainCount,
      duplicateOnChainEventCount,
      undeterminedDeliveryEventCount,
      matched: status === "MATCH",
    });
  } catch {
    return fail("Chưa thể đối chiếu Blockchain lúc này", 502);
  }
}
