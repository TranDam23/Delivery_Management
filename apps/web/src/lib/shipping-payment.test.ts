import { describe, expect, it } from "vitest";
import { isAwaitingPaymentLabel, type OrderListItem } from "./order-ui";
import { requiresPrepayment } from "./shipping-payment";

describe("requiresPrepayment", () => {
  it("chỉ bắt trả trước khi người gửi trả bằng VietQR hoặc MoMo", () => {
    expect(requiresPrepayment("sender", "vietqr")).toBe(true);
    expect(requiresPrepayment("sender", "momo")).toBe(true);
    expect(requiresPrepayment("sender", "cash")).toBe(false);
    expect(requiresPrepayment("receiver", "vietqr")).toBe(false);
    expect(requiresPrepayment(null, null)).toBe(false);
  });
});

describe("isAwaitingPaymentLabel", () => {
  const order = (status: string, payment: "pending" | "paid") => ({
    shipping_fee_payer: "sender", shipping_payment_method: "vietqr", shipping_payment_status: payment,
    order_statuses: { code: status, name: status },
  }) as unknown as OrderListItem;

  it("gắn nhãn cho đơn chưa xử lý và chưa được xác nhận tiền", () => {
    expect(isAwaitingPaymentLabel(order("CREATED", "pending"))).toBe(true);
    expect(isAwaitingPaymentLabel(order("PENDING_ASSIGNMENT", "pending"))).toBe(true);
  });

  it("không gắn nhãn khi đã trả, đã hủy hoặc đã đi đường", () => {
    expect(isAwaitingPaymentLabel(order("PENDING_ASSIGNMENT", "paid"))).toBe(false);
    expect(isAwaitingPaymentLabel(order("CANCELLED", "pending"))).toBe(false);
    expect(isAwaitingPaymentLabel(order("DELIVERING", "pending"))).toBe(false);
  });
});
