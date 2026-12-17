// Quy tắc yêu cầu trả hàng sau khi đã nhận (dùng chung cho API và giao diện).

/** Lý do trả hàng. senderFault: lỗi phía người gửi nên người gửi trả phí chiều hoàn. */
export const RETURN_REASONS = {
  DAMAGED: { label: "Hàng hư hỏng, vỡ", senderFault: true },
  WRONG_ITEM: { label: "Giao sai hàng", senderFault: true },
  MISSING: { label: "Thiếu hàng, thiếu phụ kiện", senderFault: true },
  NOT_AS_DESCRIBED: { label: "Không đúng mô tả", senderFault: true },
  CHANGED_MIND: { label: "Đổi ý, không còn nhu cầu", senderFault: false },
} as const;

export type ReturnReasonCode = keyof typeof RETURN_REASONS;
export type ReturnStatus = "PENDING_SENDER" | "SENDER_REJECTED" | "PENDING_REVIEW" | "REJECTED" | "APPROVED" | "CANCELLED";

export const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
  PENDING_SENDER: "Chờ người gửi xác nhận",
  SENDER_REJECTED: "Người gửi không đồng ý",
  PENDING_REVIEW: "Chờ điều phối viên duyệt",
  REJECTED: "Điều phối viên từ chối",
  APPROVED: "Đã duyệt, đang hoàn hàng",
  CANCELLED: "Đơn hoàn đã hủy",
};

export const DEFAULT_RETURN_WINDOW_DAYS = 3;
export const MIN_DESCRIPTION_LENGTH = 20;
export const MAX_RETURN_IMAGES = 5;

/** Hạn cuối gửi yêu cầu; null khi chưa có thời điểm giao thành công. */
export function returnDeadline(deliveredAt: string | null, windowDays: number): string | null {
  if (!deliveredAt) return null;
  return new Date(Date.parse(deliveredAt) + windowDays * 86_400_000).toISOString();
}

/** Lý do không được gửi yêu cầu; null khi được gửi. */
export function returnBlockedReason(input: {
  statusCode: string | null; deliveredAt: string | null; windowDays: number; now: Date; isReturnOrder: boolean;
}): string | null {
  if (input.isReturnOrder) return "Đây là đơn hoàn nên không yêu cầu trả tiếp được.";
  if (input.statusCode !== "DELIVERED") return "Chỉ yêu cầu trả hàng khi đơn đã giao thành công.";
  const deadline = returnDeadline(input.deliveredAt, input.windowDays);
  if (!deadline) return "Đơn chưa ghi nhận thời điểm giao nên chưa yêu cầu trả được.";
  if (input.now.getTime() > Date.parse(deadline)) return `Đã quá thời hạn ${input.windowDays} ngày kể từ khi giao hàng.`;
  return null;
}

/**
 * Người trả phí của đơn hoàn. Đơn hoàn đảo chiều: người nhận cũ là người gửi mới.
 * Lỗi phía người gửi → người gửi cũ trả khi nhận lại hàng ("receiver" của đơn hoàn);
 * người nhận đổi ý → người nhận cũ trả khi giao lại hàng ("sender" của đơn hoàn).
 */
export function returnOrderFeePayer(reason: ReturnReasonCode): "sender" | "receiver" {
  // Hàng hư hỏng do khâu vận chuyển được miễn phí hoàn (xem returnFeeWaived), nên người trả không còn ý nghĩa.
  return RETURN_REASONS[reason].senderFault ? "receiver" : "sender";
}

/** Hàng hư hỏng do khâu vận chuyển: công ty chịu phí chiều hoàn, người gửi không mất phí. */
export function returnFeeWaived(reason: ReturnReasonCode): boolean {
  return reason === "DAMAGED";
}
