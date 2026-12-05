import { describe, expect, it } from "vitest";
import {
  OrderEditLevel,
  OrderStatusCode,
  cancelNeedsRefundNote,
  canCancelOrderStatus,
  orderEditLevel,
  orderNotCancellableMessage,
} from "@delivery/shared";
import { mapOrderModifyError } from "./order-modify-access";

describe("orderEditLevel", () => {
  it("cho sửa đủ khi đơn mới tạo hoặc chờ phân công", () => {
    expect(orderEditLevel(OrderStatusCode.CREATED)).toBe(OrderEditLevel.FULL);
    expect(orderEditLevel(OrderStatusCode.PENDING_ASSIGNMENT)).toBe(OrderEditLevel.FULL);
  });

  it("chỉ cho sửa ghi chú và SĐT khi đã phân công", () => {
    expect(orderEditLevel(OrderStatusCode.ASSIGNED)).toBe(OrderEditLevel.LIMITED);
  });

  it("không cho sửa từ lúc nhận hàng trở đi, kể cả trạng thái cuối", () => {
    const locked = [
      OrderStatusCode.PICKED_UP, OrderStatusCode.IN_WAREHOUSE, OrderStatusCode.IN_TRANSIT,
      OrderStatusCode.DELIVERING, OrderStatusCode.DELIVERED, OrderStatusCode.DELIVERY_FAILED,
      OrderStatusCode.REDELIVERY, OrderStatusCode.RETURNING, OrderStatusCode.RETURNED, OrderStatusCode.CANCELLED,
    ];
    for (const status of locked) expect(orderEditLevel(status)).toBe(OrderEditLevel.NONE);
  });

  it("không cho sửa khi thiếu trạng thái", () => {
    expect(orderEditLevel(null)).toBe(OrderEditLevel.NONE);
    expect(orderEditLevel(undefined)).toBe(OrderEditLevel.NONE);
  });
});

describe("canCancelOrderStatus", () => {
  it("hủy được khi shipper chưa lấy hàng", () => {
    expect(canCancelOrderStatus(OrderStatusCode.ASSIGNED)).toBe(true);
    expect(canCancelOrderStatus(OrderStatusCode.CREATED)).toBe(true);
    expect(canCancelOrderStatus(OrderStatusCode.PENDING_ASSIGNMENT)).toBe(true);
  });

  it("không hủy được từ lúc lấy hàng trở đi", () => {
    for (const status of Object.values(OrderStatusCode)) {
      if (status === OrderStatusCode.CREATED || status === OrderStatusCode.PENDING_ASSIGNMENT || status === OrderStatusCode.ASSIGNED) continue;
      expect(canCancelOrderStatus(status)).toBe(false);
    }
    expect(canCancelOrderStatus(null)).toBe(false);
  });

  it("báo lỗi riêng cho đơn đã hủy và đơn đã giao", () => {
    expect(orderNotCancellableMessage(OrderStatusCode.CANCELLED)).toContain("đã được hủy");
    expect(orderNotCancellableMessage(OrderStatusCode.DELIVERED)).toContain("đã giao");
    expect(orderNotCancellableMessage(OrderStatusCode.RETURNED)).toContain("đã giao hoặc đã hoàn hàng");
  });
});

describe("cancelNeedsRefundNote", () => {
  it("cần ghi chú hoàn phí khi đã thu phí hoặc đã báo chuyển khoản", () => {
    expect(cancelNeedsRefundNote({ shipping_payment_status: "paid" })).toBe(true);
    expect(cancelNeedsRefundNote({ shipping_payment_status: "pending", shipping_transferred_at: "2026-11-20T01:00:00Z" })).toBe(true);
  });

  it("không cần khi chưa thanh toán", () => {
    expect(cancelNeedsRefundNote({ shipping_payment_status: "pending", shipping_transferred_at: null })).toBe(false);
    expect(cancelNeedsRefundNote({})).toBe(false);
  });
});

describe("mapOrderModifyError", () => {
  it("đổi mã lỗi database thành thông báo và HTTP status", () => {
    expect(mapOrderModifyError("ORDER_NOT_CANCELLABLE:PICKED_UP")?.status).toBe(409);
    expect(mapOrderModifyError("REFUND_NOTE_REQUIRED")?.status).toBe(400);
    expect(mapOrderModifyError("SHIPPING_FEE_LOCKED")?.status).toBe(409);
    expect(mapOrderModifyError("ORDER_NOT_FOUND")?.status).toBe(404);
  });

  it("trả null với lỗi không biết để API ghi log và trả 500", () => {
    expect(mapOrderModifyError("connection reset")).toBeNull();
  });
});
