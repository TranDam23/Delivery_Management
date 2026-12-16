/** Dùng chung cho giao diện và máy chủ: trạng thái hồ sơ cảnh báo điều phối viên và quy tắc hiển thị. */
export type EscalationStatus = "warned" | "reported" | "red" | "resolved";

/** Tên trạng thái cảnh báo. */
export const ESCALATION_STATUS_LABEL: Record<EscalationStatus, string> = {
  warned: "Đã cảnh báo, chờ xử lý",
  reported: "Điều phối viên báo đã xử lý",
  red: "Cảnh báo đỏ",
  resolved: "Đã đóng",
};

/** Số lần cảnh báo mặc định trước khi chuyển đỏ. */
export const DEFAULT_WARNING_LIMIT = 3;
/** Số ký tự tối thiểu của ghi chú. */
export const MIN_ESCALATION_NOTE = 10;

/** Một cảnh báo gửi điều phối viên. */
export interface EscalationItem {
  id: string;
  orderId: string;
  trackingCode: string;
  orderStatusName: string;
  status: EscalationStatus;
  warnCount: number;
  firstWarnedAt: string;
  lastWarnedAt: string;
  redAt: string | null;
  reportedByName: string | null;
  reportedAt: string | null;
  reportNote: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  resolveNote: string | null;
  autoResolved: boolean;
}

/** Tóm tắt hồ sơ đang mở của một đơn, dùng trên thẻ gợi ý AI. */
export interface EscalationBadge {
  id: string;
  status: EscalationStatus;
  warnCount: number;
  lastWarnedAt: string;
}

/** Nội dung nhãn cảnh báo trên giao diện. */
export function escalationBadgeText(badge: EscalationBadge, limit: number): string {
  if (badge.status === "red") return `Cảnh báo đỏ · đã cảnh báo ${badge.warnCount} lần`;
  const base = `Đã cảnh báo ${badge.warnCount}/${limit}`;
  return badge.status === "reported" ? `${base} · điều phối báo đã xử lý` : base;
}
