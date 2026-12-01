import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hashEventPayload } from "./event-payload";
import { buildBackfillCandidates, buildWarehousePayload, chainTypeForWarehouseEvent } from "./backfill-warehouse-outbox";
import { analyzeOrder, type OrderBundle, type OutboxEvent, type WarehouseEventRow } from "./integrity-analysis";
import { compareWarehouseEvent } from "./integrity-compare";

const USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function wh(id: string, type: string, time: string, legType = "TRANSFER", extra: Partial<WarehouseEventRow> = {}): WarehouseEventRow {
  return {
    id, warehouse_id: "w1", shipment_leg_id: "leg1", event_type: type, event_time: time, note: null, package_condition: "INTACT",
    actual_weight_kg: 1, leg_type: legType, is_return: false, warehouse_name: "Kho A", performed_by: USER, attempt_no: 1, sequence_no: 2, ...extra,
  };
}

function bundle(overrides: Partial<OrderBundle> = {}): OrderBundle {
  return {
    order: {
      id: "order-1", tracking_code: "DH20261117AAA111", created_at: "2026-11-17T09:00:00Z", status_code: "DELIVERING", created_by: USER,
      sender_id: null, receiver_id: null, pickup_address_id: null, delivery_address_id: null, pickup_warehouse_id: null, delivery_warehouse_id: null,
      service_type: "standard", cod_amount: 0, total_fee: 0, items: [],
    },
    outbox: [], deliveryEvents: [], warehouseEvents: [], receiverDeliveries: [], orderUpdateAudits: { count: 0, lastAt: null },
    ...overrides,
  };
}

function confirmedOutbox(deliveryEventId: string): OutboxEvent {
  return {
    id: "11111111-1111-4111-8111-111111111111", event_type: "DELIVERED", event_data_hash: `0x${"a".repeat(64)}`, event_payload: { eventTime: "2026-11-17T12:00:00Z" },
    performed_by: USER, delivery_event_id: deliveryEventId, transaction_hash: `0x${"b".repeat(64)}`, block_number: 1, tx_status: "confirmed", created_at: "2026-11-17T12:00:01Z",
  };
}

describe("khi không neo mốc kho (mặc định)", () => {
  it("không loại nào của kho được ghi lên chain và không có ứng viên bổ sung", () => {
    expect(chainTypeForWarehouseEvent({ event_type: "INBOUND", leg_type: "TRANSFER" })).toBeNull();
    expect(chainTypeForWarehouseEvent({ event_type: "OUTBOUND", leg_type: "TRANSFER" })).toBeNull();
    expect(buildBackfillCandidates(bundle({ warehouseEvents: [wh("w-a", "INBOUND", "2026-11-17T10:03:00Z")] }))).toEqual([]);
  });

  it("quét integrity không báo mốc kho thiếu trên chain", () => {
    expect(analyzeOrder(bundle({ warehouseEvents: [wh("w-a", "INBOUND", "2026-11-17T10:03:00Z")] }), null)).toEqual([]);
  });
});

describe("khi BLOCKCHAIN_ANCHOR_WAREHOUSE_EVENTS=true", () => {
  beforeEach(() => { vi.stubEnv("BLOCKCHAIN_ANCHOR_WAREHOUSE_EVENTS", "true"); });
  afterEach(() => { vi.unstubAllEnvs(); });
  warehouseAnchoringTests();
});

function warehouseAnchoringTests(): void {
describe("chainTypeForWarehouseEvent", () => {
  it("chỉ nhập kho và xuất kho trung chuyển được ghi lên chain", () => {
    expect(chainTypeForWarehouseEvent({ event_type: "INBOUND", leg_type: "TRANSFER" })).toBe("IN_WAREHOUSE");
    expect(chainTypeForWarehouseEvent({ event_type: "INBOUND", leg_type: "LAST_MILE" })).toBe("IN_WAREHOUSE");
    expect(chainTypeForWarehouseEvent({ event_type: "OUTBOUND", leg_type: "TRANSFER" })).toBe("IN_TRANSIT");
    expect(chainTypeForWarehouseEvent({ event_type: "OUTBOUND", leg_type: "LAST_MILE" })).toBeNull();
  });
});

describe("buildBackfillCandidates", () => {
  it("liệt kê sự kiện kho chưa có Outbox theo thứ tự thời gian và bỏ qua loại không ghi chain", () => {
    const candidates = buildBackfillCandidates(bundle({
      warehouseEvents: [
        wh("w-b", "OUTBOUND", "2026-11-17T10:07:00Z"),
        wh("w-a", "INBOUND", "2026-11-17T10:03:00Z"),
        wh("w-c", "OUTBOUND", "2026-11-17T10:20:00Z", "LAST_MILE"),
      ],
    }));
    expect(candidates.map((candidate) => candidate.warehouseEventId)).toEqual(["w-a", "w-b"]);
    expect(candidates.map((candidate) => candidate.chainEventType)).toEqual(["IN_WAREHOUSE", "IN_TRANSIT"]);
    expect(candidates.every((candidate) => candidate.blockedReason === null)).toBe(true);
  });

  it("bỏ qua sự kiện kho đã có Outbox", () => {
    const anchored: OutboxEvent = { ...confirmedOutbox("x"), id: "22222222-2222-4222-8222-222222222222", event_type: "IN_WAREHOUSE", delivery_event_id: null, tx_status: "pending", event_payload: { warehouseEventId: "W-A" } };
    const candidates = buildBackfillCandidates(bundle({ outbox: [anchored], warehouseEvents: [wh("w-a", "INBOUND", "2026-11-17T10:03:00Z"), wh("w-b", "OUTBOUND", "2026-11-17T10:07:00Z")] }));
    expect(candidates.map((candidate) => candidate.warehouseEventId)).toEqual(["w-b"]);
  });

  it("đánh dấu cần ghi muộn khi đơn đã có mốc muộn hơn lên chain", () => {
    const delivery = { id: "d1", delivery_id: "dl", event_time: "2026-11-17T12:00:00Z", location_lat: null, location_lng: null, note: null, image_url: null, status_code: "DELIVERED", status_name: "Đã giao", chain_event_type: "DELIVERED", performed_by: USER };
    const candidates = buildBackfillCandidates(bundle({
      outbox: [confirmedOutbox("d1")],
      deliveryEvents: [delivery],
      warehouseEvents: [wh("w-a", "INBOUND", "2026-11-17T10:03:00Z"), wh("w-late", "INBOUND", "2026-11-17T13:00:00Z")],
    }));
    expect(candidates.find((candidate) => candidate.warehouseEventId === "w-a")).toMatchObject({ needsLateAnchor: true, blockedReason: null });
    expect(candidates.find((candidate) => candidate.warehouseEventId === "w-late")).toMatchObject({ needsLateAnchor: false, blockedReason: null });
  });

  it("không bổ sung khi thiếu người thực hiện", () => {
    const [candidate] = buildBackfillCandidates(bundle({ warehouseEvents: [wh("w-a", "INBOUND", "2026-11-17T10:03:00Z", "TRANSFER", { performed_by: null })] }));
    expect(candidate?.blockedReason).toContain("người thực hiện");
  });
});

describe("buildWarehousePayload", () => {
  it("giống payload của API nhập/xuất kho và khớp bản ghi nguồn khi đối chiếu toàn vẹn", () => {
    const row = wh("w-a", "INBOUND", "2026-11-17T10:03:43.592+00:00");
    const payload = buildWarehousePayload(row);
    expect(Object.keys(payload).sort()).toEqual([
      "actualWeightKg", "attemptNo", "eventTime", "isReturn", "legType", "note", "packageCondition",
      "sequenceNo", "shipmentLegId", "warehouseEventId", "warehouseEventType", "warehouseId",
    ]);
    expect(compareWarehouseEvent(payload, row)).toEqual([]);
  });

  it("event bổ sung đi qua báo cáo toàn vẹn mà không bị báo lệch", () => {
    const row = wh("33333333-3333-4333-8333-333333333333", "INBOUND", "2026-11-17T10:03:43.592+00:00");
    const full = { ...buildWarehousePayload(row), orderId: "order-1", trackingCode: "DH20261117AAA111", eventType: "IN_WAREHOUSE", performedBy: USER };
    const { payload, hash } = hashEventPayload(full);
    const event: OutboxEvent = {
      id: "44444444-4444-4444-8444-444444444444", event_type: "IN_WAREHOUSE", event_data_hash: hash, event_payload: payload, performed_by: USER,
      delivery_event_id: null, transaction_hash: null, block_number: null, tx_status: "pending", created_at: "2026-11-23T10:00:00Z",
    };
    expect(analyzeOrder(bundle({ outbox: [event], warehouseEvents: [row] }), null)).toEqual([]);
  });
});
}
