import { describe, expect, it } from "vitest";
import { analyzeOrder, chainEventIdFromUuid, type OrderBundle, type OutboxEvent } from "./blockchain/integrity-analysis";
import { hashEventPayload } from "./blockchain/event-payload";
import { assessCorrectionRisk, correctionRequestSchema, requiresSecondApproval } from "./data-corrections";
import { validateChanges } from "./correction-service";
import { incidentFingerprint, isIncidentWorthy } from "./integrity-incidents";

describe("assessCorrectionRisk", () => {
  it("điều chỉnh tiền là rủi ro cao", () => {
    expect(assessCorrectionRisk("orders", { cod_amount: 0 }, {}).highRisk).toBe(true);
    expect(assessCorrectionRisk("orders", { total_fee: 1000 }, {}).highRisk).toBe(true);
    expect(assessCorrectionRisk("cod_transactions", { amount: 10 }, {}).highRisk).toBe(true);
  });

  it("đổi trạng thái vào hoặc ra khỏi trạng thái kết thúc là rủi ro cao", () => {
    expect(assessCorrectionRisk("orders", { status_code: "DELIVERED" }, { status_code: "DELIVERING" }).highRisk).toBe(true);
    expect(assessCorrectionRisk("orders", { status_code: "DELIVERING" }, { status_code: "RETURNED" }).highRisk).toBe(true);
  });

  it("sửa ghi chú hoặc đổi trạng thái giữa chừng là rủi ro thấp", () => {
    expect(assessCorrectionRisk("delivery_events", { note: "đã sửa" }, {}).highRisk).toBe(false);
    expect(assessCorrectionRisk("orders", { status_code: "ASSIGNED" }, { status_code: "PENDING_ASSIGNMENT" }).highRisk).toBe(false);
  });
});

describe("requiresSecondApproval", () => {
  it("điều phối viên luôn cần Admin duyệt", () => {
    expect(requiresSecondApproval("DISPATCHER", { highRisk: false, reasons: [] })).toBe(true);
  });
  it("Admin chỉ cần người duyệt thứ hai khi rủi ro cao", () => {
    expect(requiresSecondApproval("ADMIN", { highRisk: false, reasons: [] })).toBe(false);
    expect(requiresSecondApproval("ADMIN", { highRisk: true, reasons: ["x"] })).toBe(true);
  });
});

describe("correctionRequestSchema", () => {
  const base = { orderId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", targetTable: "orders", targetId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", changes: { cod_amount: 0 }, category: "DATA_ENTRY_ERROR" };
  it("bắt buộc lý do đủ dài", () => {
    expect(correctionRequestSchema.safeParse({ ...base, reason: "ngắn" }).success).toBe(false);
    expect(correctionRequestSchema.safeParse({ ...base, reason: "Nhập nhầm số tiền COD, đã xác nhận với khách qua điện thoại" }).success).toBe(true);
  });
  it("từ chối bảng không nằm trong danh sách cho phép", () => {
    expect(correctionRequestSchema.safeParse({ ...base, targetTable: "users", reason: "Lý do đủ dài để hợp lệ nhé" }).success).toBe(false);
  });
});

describe("validateChanges", () => {
  it("kiểm tra kiểu từng trường", () => {
    expect(validateChanges("orders", { cod_amount: 1000 })).toBeNull();
    expect(validateChanges("orders", { cod_amount: -1 })).not.toBeNull();
    expect(validateChanges("orders", { status_code: "KHONG_CO" })).not.toBeNull();
    expect(validateChanges("orders", { status_code: "DELIVERED" })).toBeNull();
    expect(validateChanges("warehouse_events", { package_condition: "DAMAGED", actual_weight_kg: 2 })).toBeNull();
    expect(validateChanges("delivery_events", { event_time: "không phải ngày" })).not.toBeNull();
  });
  it("từ chối cột ngoài danh sách cho phép", () => {
    expect(validateChanges("orders", { tracking_code: "X" })).not.toBeNull();
    expect(validateChanges("cod_transactions", { status: "reconciled" })).not.toBeNull();
  });
});

const ORDER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const E_CREATED = "11111111-1111-4111-8111-111111111111";
const createdPayload = {
  senderId: "s1", receiverId: "r1", pickupAddressId: "pa", deliveryAddressId: "da", serviceType: "standard", codAmount: 300000, totalFee: 25000,
  orderId: ORDER_ID, trackingCode: "DH1", eventType: "ORDER_CREATED",
};

function bundleWith(codAmount: number, corrections: OrderBundle["corrections"]): OrderBundle {
  const { payload, hash } = hashEventPayload(createdPayload);
  const event: OutboxEvent = {
    id: E_CREATED, event_type: "ORDER_CREATED", event_data_hash: hash, event_payload: payload, performed_by: null, delivery_event_id: null,
    transaction_hash: `0x${"a".repeat(64)}`, block_number: 1, tx_status: "confirmed", created_at: "2026-11-19T10:00:00.000Z",
  };
  return {
    order: {
      sender_id: "s1", receiver_id: "r1", pickup_address_id: "pa", delivery_address_id: "da", pickup_warehouse_id: "w1", delivery_warehouse_id: "w2",
      service_type: "standard", cod_amount: codAmount, total_fee: 25000, items: [], id: ORDER_ID, tracking_code: "DH1", created_at: "2026-11-19T09:59:00.000Z", status_code: "ASSIGNED", created_by: null,
    },
    outbox: [event], deliveryEvents: [], warehouseEvents: [], receiverDeliveries: [], orderUpdateAudits: { count: 0, lastAt: null }, corrections,
  };
}

describe("analyzeOrder với điều chỉnh dữ liệu", () => {
  it("sửa COD ngoài quy trình là bất thường nghiêm trọng và đáng ghi thành sự cố", () => {
    const findings = analyzeOrder(bundleWith(0, []), null);
    const changed = findings.find((finding) => finding.code === "DATA_CHANGED");
    expect(changed?.severity).toBe("critical");
    expect(changed && isIncidentWorthy(changed)).toBe(true);
  });

  it("điều chỉnh có duyệt giải thích đúng chênh lệch thì chỉ là cảnh báo nhẹ, không thành sự cố", () => {
    const correction = { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", target_table: "orders", target_id: ORDER_ID, fields: ["cod_amount"], applied_at: "2026-11-20T00:00:00Z" };
    const findings = analyzeOrder(bundleWith(0, [correction]), null);
    const changed = findings.find((finding) => finding.code === "DATA_CHANGED");
    expect(changed?.severity).toBe("warning");
    expect(changed?.explainedByCorrection).toBe(correction.id);
    expect(changed && isIncidentWorthy(changed)).toBe(false);
  });

  it("điều chỉnh trường khác không che được chênh lệch của trường chưa được điều chỉnh", () => {
    const correction = { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", target_table: "orders", target_id: ORDER_ID, fields: ["total_fee"], applied_at: "2026-11-20T00:00:00Z" };
    const changed = analyzeOrder(bundleWith(0, [correction]), null).find((finding) => finding.code === "DATA_CHANGED");
    expect(changed?.severity).toBe("critical");
  });

  it("dữ liệu khớp bản chụp thì không có bất thường", () => {
    expect(analyzeOrder(bundleWith(300000, []), null).filter((finding) => finding.code === "DATA_CHANGED")).toEqual([]);
  });
});

describe("incidentFingerprint", () => {
  it("ổn định theo đơn, loại và sự kiện để sửa lại rồi tái diễn vẫn là cùng một sự cố", () => {
    const a = incidentFingerprint({ orderId: ORDER_ID, code: "DATA_CHANGED", eventId: E_CREATED });
    expect(a).toBe(incidentFingerprint({ orderId: ORDER_ID, code: "DATA_CHANGED", eventId: E_CREATED }));
    expect(a).not.toBe(incidentFingerprint({ orderId: ORDER_ID, code: "SOURCE_MISSING", eventId: E_CREATED }));
    expect(chainEventIdFromUuid(E_CREATED)).toMatch(/^0x/);
  });
});
