import { describe, expect, it } from "vitest";
import { canReceiveFeedback, customerFeedbackSchema, feedbackAuthorRole } from "./order-feedback";

describe("customerFeedbackSchema", () => {
  it("chấp nhận đánh giá có sao và phân loại", () => {
    const r = customerFeedbackSchema.safeParse({ kind: "REVIEW", rating: 5, category: "DELIVERY_TIME", message: "Giao hàng rất nhanh" });
    expect(r.success).toBe(true);
  });
  it("từ chối đánh giá thiếu sao hoặc phản ánh có sao", () => {
    expect(customerFeedbackSchema.safeParse({ kind: "REVIEW", rating: null, message: "Giao hàng rất nhanh" }).success).toBe(false);
    expect(customerFeedbackSchema.safeParse({ kind: "COMPLAINT", rating: 3, message: "Hàng bị móp méo" }).success).toBe(false);
  });
  it("giới hạn độ dài nội dung và số sao", () => {
    expect(customerFeedbackSchema.safeParse({ kind: "REVIEW", rating: 5, message: "ngắn" }).success).toBe(false);
    expect(customerFeedbackSchema.safeParse({ kind: "REVIEW", rating: 5, message: "a".repeat(501) }).success).toBe(false);
    expect(customerFeedbackSchema.safeParse({ kind: "REVIEW", rating: 6, message: "Giao hàng rất nhanh" }).success).toBe(false);
  });
});

describe("feedbackAuthorRole / canReceiveFeedback", () => {
  const order = { sender_user_id: "a", receiver_user_id: "b" };
  it("phân biệt người gửi, người nhận và người ngoài", () => {
    expect(feedbackAuthorRole(order, "a")).toBe("SENDER");
    expect(feedbackAuthorRole(order, "b")).toBe("RECEIVER");
    expect(feedbackAuthorRole(order, "c")).toBeNull();
  });
  it("chỉ đơn đã giao mới nhận ý kiến", () => {
    expect(canReceiveFeedback("DELIVERED")).toBe(true);
    expect(canReceiveFeedback("IN_TRANSIT")).toBe(false);
    expect(canReceiveFeedback(null)).toBe(false);
  });
});
