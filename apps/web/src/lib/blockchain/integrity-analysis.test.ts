import { describe, expect, it } from "vitest";
import { hashEventPayload } from "./event-payload";
import { buildReplay, analyzeOrder, chainEventIdFromUuid, checkStatusConsistency, type ChainEvent, type OrderBundle, type OutboxEvent } from "./integrity-analysis";
import { compareDeliveryEvent, compareOrderCreated, compareWarehouseEvent, itemsEqual, parseInstant, type LiveOrder } from "./integrity-compare";
import { onChainEventIdFromDatabaseUuid } from "./record-event";

const ORDER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const E_CREATED = "11111111-1111-4111-8111-111111111111";
const E_DELIVERY = "22222222-2222-4222-8222-222222222222";
const DELIVERY_EVENT_ID = "33333333-3333-4333-8333-333333333333";
const E_WAREHOUSE = "44444444-4444-4444-8444-444444444444";
const WAREHOUSE_EVENT_ID = "55555555-5555-4555-8555-555555555555";

const items = [{ item_name: "Áo thun", item_type: "Hàng hóa", quantity: 2, weight: 0.5, length: 20, width: 10, height: 5, declared_value: 200000, note: null }];

const liveOrder: LiveOrder = {
  sender_id: "s1", receiver_id: "r1", pickup_address_id: "pa", delivery_address_id: "da",
  pickup_warehouse_id: "w1", delivery_warehouse_id: "w2", service_type: "standard", cod_amount: 300000, total_fee: 25000, items,
};

function snapshot(payload: Record<string, unknown>) {
  const { payload: normalized, hash } = hashEventPayload(payload);
  return { payload: normalized as Record<string, unknown>, hash };
}

function outbox(id: string, type: string, payload: Record<string, unknown>, extra: Partial<OutboxEvent> = {}): OutboxEvent {
  const { payload: stored, hash } = snapshot(payload);
  return {
    id, event_type: type, event_data_hash: hash, event_payload: stored, performed_by: USER_ID, delivery_event_id: null,
    transaction_hash: `0x${"a".repeat(64)}`, block_number: 100, tx_status: "confirmed", created_at: "2026-11-19T10:00:00.000Z", ...extra,
  };
}

const createdPayload = {
  senderId: "s1", receiverId: "r1", pickupAddressId: "pa", deliveryAddressId: "da", serviceType: "standard", codAmount: 300000, totalFee: 25000,
  items: [{ item_name: "Áo thun", item_type: "Hàng hóa", quantity: 2, weight: 0.5, length: 20, width: 10, height: 5, declared_value: 200000 }],
  orderId: ORDER_ID, trackingCode: "DH20261119ABC123", eventType: "ORDER_CREATED", performedBy: USER_ID,
};
const deliveryPayload = {
  deliveryEventId: DELIVERY_EVENT_ID, deliveryId: "d1", note: "Đã giao", imageUrl: "https://img/1.jpg", locationLat: 21.03, locationLng: 105.85,
  fromStatus: "DELIVERING", toStatus: "DELIVERED", eventTime: "2026-11-19T12:00:00.000000+00:00",
};
const warehousePayload = {
  warehouseEventId: WAREHOUSE_EVENT_ID, warehouseId: "w1", warehouseEventType: "INBOUND", shipmentLegId: "leg1", note: null,
  packageCondition: "INTACT", actualWeightKg: 1, eventTime: "2026-11-19T11:00:00.000000+00:00",
};

function bundle(overrides: Partial<OrderBundle> = {}): OrderBundle {
  return {
    order: { ...liveOrder, id: ORDER_ID, tracking_code: "DH20261119ABC123", created_at: "2026-11-19T09:59:00.000Z", status_code: "DELIVERED", created_by: USER_ID },
    outbox: [
      outbox(E_CREATED, "ORDER_CREATED", createdPayload),
      outbox(E_WAREHOUSE, "IN_WAREHOUSE", warehousePayload),
      outbox(E_DELIVERY, "DELIVERED", deliveryPayload, { delivery_event_id: DELIVERY_EVENT_ID, created_at: "2026-11-19T12:00:01.000Z" }),
    ],
    deliveryEvents: [{
      id: DELIVERY_EVENT_ID, delivery_id: "d1", event_time: "2026-11-19T12:00:00+00:00", location_lat: 21.03, location_lng: 105.85,
      note: "Đã giao", image_url: "https://img/1.jpg", status_code: "DELIVERED", status_name: "Đã giao", chain_event_type: "DELIVERED", performed_by: USER_ID,
    }],
    warehouseEvents: [{
      id: WAREHOUSE_EVENT_ID, warehouse_id: "w1", shipment_leg_id: "leg1", event_type: "INBOUND", event_time: "2026-11-19T11:00:00+00:00", note: null,
      package_condition: "INTACT", actual_weight_kg: 1, leg_type: "TRANSFER", is_return: false, warehouse_name: "Kho A",
    }],
    receiverDeliveries: [],
    orderUpdateAudits: { count: 0, lastAt: null },
    ...overrides,
  };
}

function chainFor(b: OrderBundle): ChainEvent[] {
  return b.outbox.map((event, index) => ({
    eventId: chainEventIdFromUuid(event.id), eventType: event.event_type, performedBy: "0x0", eventDataHash: event.event_data_hash!.toLowerCase(), timestamp: 1_700_000_000 + index * 60,
  }));
}

describe("chainEventIdFromUuid", () => {
  it("giống cách ứng dụng tạo eventId on-chain", () => {
    expect(chainEventIdFromUuid(E_CREATED)).toBe(onChainEventIdFromDatabaseUuid(E_CREATED).toLowerCase());
  });
});

describe("integrity-compare", () => {
  it("không báo lệch khi dữ liệu khớp, kể cả khác kiểu số và chuỗi", () => {
    expect(compareOrderCreated(createdPayload, liveOrder)).toEqual([]);
    expect(compareDeliveryEvent(deliveryPayload, bundle().deliveryEvents[0]!, "DELIVERED")).toEqual([]);
    expect(compareWarehouseEvent(warehousePayload, bundle().warehouseEvents[0]!)).toEqual([]);
  });

  it("báo lệch COD và phí khi bị sửa", () => {
    const diffs = compareOrderCreated(createdPayload, { ...liveOrder, cod_amount: 0, total_fee: 1000 });
    expect(diffs.map((diff) => diff.field).sort()).toEqual(["codAmount", "totalFee"]);
    expect(diffs.find((diff) => diff.field === "codAmount")).toMatchObject({ snapshot: 300000, current: 0 });
  });

  it("báo lệch hàng hóa nhưng không phụ thuộc thứ tự", () => {
    const two = [...items, { ...items[0]!, item_name: "Quần" }];
    expect(itemsEqual([...createdPayload.items, { item_name: "Quần", item_type: "Hàng hóa", quantity: 2, weight: 0.5, length: 20, width: 10, height: 5, declared_value: 200000 }], [two[1]!, two[0]!])).toBe(true);
    expect(compareOrderCreated(createdPayload, { ...liveOrder, items: [{ ...items[0]!, quantity: 9 }] }).map((diff) => diff.field)).toEqual(["items"]);
  });

  it("bỏ qua trường không có trong bản chụp", () => {
    expect(compareOrderCreated({ orderId: "x" }, { ...liveOrder, cod_amount: 5 })).toEqual([]);
  });

  it("phát hiện sửa ghi chú, ảnh, thời gian và trạng thái của sự kiện giao nhận", () => {
    const live = { ...bundle().deliveryEvents[0]!, note: "Chưa giao", image_url: "https://img/2.jpg", event_time: "2026-11-20T12:00:00+00:00", status_code: "DELIVERY_FAILED" };
    expect(compareDeliveryEvent(deliveryPayload, live, "DELIVERED").map((diff) => diff.field).sort()).toEqual(["eventTime", "imageUrl", "note", "status"]);
  });

  it("đọc được cả hai dạng thời gian của Postgres và JSON", () => {
    expect(parseInstant("2026-11-19 12:00:00.123456+00")).toBe(parseInstant("2026-11-19T12:00:00.123456+00:00"));
    expect(parseInstant("2026-11-19 19:00:00+07")).toBe(parseInstant("2026-11-19T12:00:00Z"));
    const live = { ...bundle().deliveryEvents[0]!, event_time: "2026-11-19T12:00:00+00:00" };
    expect(compareDeliveryEvent({ eventTime: "2026-11-19 12:00:00+00" }, live, "DELIVERED")).toEqual([]);
  });

  it("coi null, rỗng và thiếu là như nhau", () => {
    expect(compareWarehouseEvent({ note: null }, { ...bundle().warehouseEvents[0]!, note: "" })).toEqual([]);
  });
});

describe("analyzeOrder", () => {
  it("đơn nguyên vẹn và khớp chain thì không có phát hiện nào", () => {
    const b = bundle();
    expect(analyzeOrder(b, chainFor(b))).toEqual([]);
  });

  it("sửa COD trực tiếp trong database bị báo mức nghiêm trọng", () => {
    const b = bundle();
    b.order.cod_amount = 0;
    const findings = analyzeOrder(b, chainFor(b));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ code: "DATA_CHANGED", severity: "critical", eventType: "ORDER_CREATED", auditExplained: false });
  });

  it("thay đổi có audit log sửa đơn chỉ là cảnh báo", () => {
    const b = bundle({ orderUpdateAudits: { count: 1, lastAt: "2026-11-19T11:00:00Z" } });
    b.order.cod_amount = 0;
    expect(analyzeOrder(b, chainFor(b))[0]).toMatchObject({ code: "DATA_CHANGED", severity: "warning", auditExplained: true });
  });

  it("sửa payload mà không sửa hash bị bắt bằng SNAPSHOT_HASH_MISMATCH", () => {
    const b = bundle();
    (b.outbox[0]!.event_payload as Record<string, unknown>).codAmount = 0;
    const codes = analyzeOrder(b, null).map((finding) => finding.code);
    expect(codes).toContain("SNAPSHOT_HASH_MISMATCH");
  });

  it("sửa cả payload lẫn hash vẫn bị bắt vì hash trên chain không đổi", () => {
    const b = bundle();
    const chain = chainFor(b);
    const forged = hashEventPayload({ ...createdPayload, codAmount: 0 });
    b.outbox[0]!.event_payload = forged.payload;
    b.outbox[0]!.event_data_hash = forged.hash;
    const codes = analyzeOrder(b, chain).map((finding) => finding.code);
    expect(codes).toContain("CHAIN_HASH_MISMATCH");
  });

  it("event confirmed mà chain không có, hoặc chain có event database không còn, đều bị báo", () => {
    const b = bundle();
    const chain = chainFor(b).filter((event) => event.eventType !== "DELIVERED");
    chain.push({ eventId: chainEventIdFromUuid("99999999-9999-4999-8999-999999999999"), eventType: "IN_TRANSIT", performedBy: "0x0", eventDataHash: `0x${"c".repeat(64)}`, timestamp: 1_700_001_000 });
    const codes = analyzeOrder(b, chain).map((finding) => finding.code).sort();
    expect(codes).toEqual(["CHAIN_EVENT_MISSING", "CHAIN_EXTRA_EVENT"]);
  });

  it("dữ liệu nguồn bị xóa bị báo SOURCE_MISSING", () => {
    const b = bundle({ deliveryEvents: [] });
    expect(analyzeOrder(b, chainFor(b)).map((finding) => finding.code)).toContain("SOURCE_MISSING");
  });

  it("đơn đã giao nhưng không có sự kiện DELIVERED chỉ là cảnh báo", () => {
    const b = bundle({ deliveryEvents: [] });
    b.outbox = [b.outbox[0]!];
    const codes = analyzeOrder(b, null).map((finding) => finding.code);
    expect(codes).toContain("TERMINAL_STATUS_NO_EVENT");
  });

  it("không đối chiếu chain khi chain null nhưng vẫn kiểm tra dữ liệu", () => {
    const b = bundle();
    b.order.total_fee = 1;
    expect(analyzeOrder(b, null).map((finding) => finding.code)).toEqual(["DATA_CHANGED"]);
  });
});

describe("buildReplay", () => {
  it("quy trình nguyên vẹn thì mọi mốc khớp và thứ tự đúng", () => {
    const b = bundle();
    const replay = buildReplay(b, chainFor(b));
    expect(replay.rows.map((row) => row.status)).toEqual(["match", "match", "match"]);
    expect(replay.sequenceMatches).toBe(true);
    expect(replay.chainLastEventType).toBe("DELIVERED");
    expect(replay.dbStatus).toBe("DELIVERED");
  });

  it("phân loại pending, db_only, chain_only và mismatch", () => {
    const b = bundle();
    b.outbox[2]!.tx_status = "pending";
    b.outbox[1]!.event_data_hash = `0x${"d".repeat(64)}`;
    b.deliveryEvents.push({ ...b.deliveryEvents[0]!, id: "66666666-6666-4666-8666-666666666666", chain_event_type: "DELIVERING", status_code: "DELIVERING", event_time: "2026-11-19T11:30:00+00:00" });
    const chain = chainFor(bundle()).filter((event) => event.eventType !== "DELIVERED");
    chain.push({ eventId: chainEventIdFromUuid("77777777-7777-4777-8777-777777777777"), eventType: "RETURNED", performedBy: "0x0", eventDataHash: `0x${"e".repeat(64)}`, timestamp: 1_700_005_000 });
    const statuses = buildReplay(b, chain).rows.map((row) => row.status);
    expect(statuses).toContain("pending");
    expect(statuses).toContain("db_only");
    expect(statuses).toContain("chain_only");
    expect(statuses).toContain("mismatch");
  });

  it("phát hiện thứ tự trên chain khác thứ tự trong database", () => {
    const b = bundle();
    const chain = chainFor(b).reverse().map((event, index) => ({ ...event, timestamp: 1_700_000_000 + index }));
    expect(buildReplay(b, chain).sequenceMatches).toBe(false);
  });

  it("không đọc được chain thì vẫn dựng phía database và không kết luận về thứ tự", () => {
    const replay = buildReplay(bundle(), null);
    expect(replay.rows).toHaveLength(3);
    expect(replay.sequenceMatches).toBeNull();
    expect(replay.chainLastEventType).toBeNull();
    expect(replay.rows.every((row) => row.chain === null)).toBe(true);
  });
});

describe("kiểm tra trạng thái đơn với blockchain", () => {
  it("trạng thái ASSIGNED sau khi nhập kho là hợp lệ nên không bị báo", () => {
    expect(checkStatusConsistency("ASSIGNED", new Set(["PICKED_UP", "IN_WAREHOUSE"])).level).toBe("ok");
  });

  it("chain đã có mốc giao thành công mà database ghi trạng thái khác thì bị báo", () => {
    const check = checkStatusConsistency("DELIVERING", new Set(["PICKED_UP", "DELIVERED"]));
    expect(check.level).toBe("suspicious");
    expect(check.message).toContain("DELIVERED");
  });

  it("chain đã có mốc hoàn hàng hoặc hủy mà database ghi trạng thái khác thì bị báo", () => {
    expect(checkStatusConsistency("DELIVERED", new Set(["RETURNED"])).level).toBe("suspicious");
    expect(checkStatusConsistency("ASSIGNED", new Set(["CANCELLED"])).level).toBe("suspicious");
  });

  it("đã lấy hàng trên chain mà database quay về trước lúc lấy hàng thì bị báo", () => {
    expect(checkStatusConsistency("CREATED", new Set(["PICKED_UP"])).level).toBe("suspicious");
    expect(checkStatusConsistency("PENDING_ASSIGNMENT", new Set(["IN_WAREHOUSE"])).level).toBe("suspicious");
  });

  it("chưa có mốc nào được neo thì không kết luận", () => {
    expect(checkStatusConsistency("DELIVERED", new Set()).level).toBe("unknown");
  });

  it("sửa trạng thái trực tiếp trong database tạo phát hiện STATUS_MISMATCH và hiện trong đối chiếu quy trình", () => {
    const b = bundle();
    b.order.status_code = "DELIVERING";
    const findings = analyzeOrder(b, chainFor(b));
    expect(findings.map((finding) => finding.code)).toContain("STATUS_MISMATCH");
    expect(findings.find((finding) => finding.code === "STATUS_MISMATCH")?.severity).toBe("critical");
    expect(buildReplay(b, chainFor(b)).statusCheck.level).toBe("suspicious");
  });

  it("đơn nguyên vẹn thì trạng thái khớp", () => {
    const b = bundle();
    expect(buildReplay(b, chainFor(b)).statusCheck.level).toBe("ok");
  });
});
