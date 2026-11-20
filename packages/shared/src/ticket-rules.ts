/** Vòng đời ticket hỗ trợ/khiếu nại: open → in_progress → resolved | rejected. */
export const TicketStatus = {
  OPEN: "open",
  IN_PROGRESS: "in_progress",
  RESOLVED: "resolved",
  REJECTED: "rejected",
} as const;
export type TicketStatus = (typeof TicketStatus)[keyof typeof TicketStatus];

export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  open: "Chờ tiếp nhận",
  in_progress: "Đang xử lý",
  resolved: "Đã giải quyết",
  rejected: "Từ chối",
};

const TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  open: [TicketStatus.IN_PROGRESS, TicketStatus.RESOLVED, TicketStatus.REJECTED],
  in_progress: [TicketStatus.RESOLVED, TicketStatus.REJECTED],
  resolved: [],
  rejected: [],
};

export function isTicketStatus(value: unknown): value is TicketStatus {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(TRANSITIONS, value);
}

export function canTransitionTicket(from: TicketStatus, to: TicketStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function ticketTransitionsFrom(from: TicketStatus): readonly TicketStatus[] {
  return TRANSITIONS[from];
}

/** Đóng ticket (giải quyết hoặc từ chối) bắt buộc có nội dung phản hồi cho người gửi. */
export function ticketNeedsResponse(to: TicketStatus): boolean {
  return to === TicketStatus.RESOLVED || to === TicketStatus.REJECTED;
}

export const TICKET_RESPONSE_MIN_LENGTH = 5;
export const TICKET_MESSAGE_MIN_LENGTH = 10;
export const TICKET_MAX_PER_ORDER_PER_USER = 5;
