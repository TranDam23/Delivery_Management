import { z } from "zod";
import { OrderStatusCode } from "@delivery/shared";

export const FEEDBACK_CATEGORIES = ["SHIPPER_ATTITUDE", "DELIVERY_TIME", "PACKAGE_CONDITION", "OTHER"] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const FEEDBACK_CATEGORY_LABEL: Record<FeedbackCategory, string> = {
  SHIPPER_ATTITUDE: "Thái độ shipper",
  DELIVERY_TIME: "Thời gian giao",
  PACKAGE_CONDITION: "Tình trạng hàng",
  OTHER: "Khác",
};

export const FEEDBACK_MESSAGE_MAX = 500;

export const customerFeedbackSchema = z.object({
  kind: z.enum(["REVIEW", "COMPLAINT"]),
  rating: z.number().int().min(1).max(5).nullable(),
  category: z.enum(FEEDBACK_CATEGORIES).nullable().default(null),
  message: z.string().trim().min(10, "Nội dung cần ít nhất 10 ký tự.").max(FEEDBACK_MESSAGE_MAX, `Nội dung tối đa ${FEEDBACK_MESSAGE_MAX} ký tự.`),
}).superRefine((value, context) => {
  if ((value.kind === "REVIEW") !== (value.rating !== null)) {
    context.addIssue({ code: "custom", path: ["rating"], message: "Đánh giá cần chọn từ 1 đến 5 sao; phản ánh không dùng số sao." });
  }
});
export type CustomerFeedbackInput = z.infer<typeof customerFeedbackSchema>;

export type FeedbackAuthorRole = "SENDER" | "RECEIVER";

/** Xác định vai trò của khách trên đơn; null nếu không liên quan tới đơn. */
export function feedbackAuthorRole(
  order: { sender_user_id: string | null; receiver_user_id: string | null },
  userId: string,
): FeedbackAuthorRole | null {
  if (order.receiver_user_id === userId) return "RECEIVER";
  if (order.sender_user_id === userId) return "SENDER";
  return null;
}

/** Chỉ đơn đã giao thành công mới nhận ý kiến. */
export function canReceiveFeedback(statusCode: string | null | undefined): boolean {
  return statusCode === OrderStatusCode.DELIVERED;
}
