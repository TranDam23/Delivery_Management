// Quy tắc đăng ký thêm lượng đơn của shipper: kiểm tra ngày, số lượng và lý do.

/** Trạng thái yêu cầu thêm đơn. */
export type CapacityRequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";

/** Nhãn trạng thái. */
export const CAPACITY_REQUEST_STATUS_LABEL: Record<CapacityRequestStatus, string> = {
  PENDING: "Chờ duyệt",
  APPROVED: "Đã duyệt",
  REJECTED: "Bị từ chối",
  CANCELLED: "Đã hủy",
};

/** Lý do xin thêm đơn tối thiểu (ký tự). */
export const MIN_CAPACITY_REASON = 10;
/** Lý do từ chối tối thiểu (ký tự). */
export const MIN_CAPACITY_REJECT_NOTE = 5;
/** Số đơn xin thêm tối đa trong một yêu cầu. */
export const MAX_EXTRA_ORDERS = 100;
/** Giới hạn đơn mỗi ngày tối đa của một shipper (khớp ràng buộc cột daily_assignment_limit). */
export const MAX_DAILY_CEILING = 500;
/** Được đăng ký trước tối đa bao nhiêu ngày. */
export const MAX_ADVANCE_DAYS = 7;

/** Ngày theo giờ Việt Nam (UTC+7) dạng YYYY-MM-DD. */
export function vietnamDateString(now: Date = new Date()): string {
  return new Date(now.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** Cộng số ngày vào một ngày YYYY-MM-DD. */
function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Ngày làm việc hợp lệ: từ hôm nay đến tối đa 7 ngày tới (giờ Việt Nam). Trả thông báo lỗi hoặc null. */
export function workDateError(workDate: string, now: Date = new Date()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate) || Number.isNaN(Date.parse(`${workDate}T00:00:00Z`))) return "Ngày không hợp lệ.";
  const today = vietnamDateString(now);
  if (workDate < today) return "Không thể đăng ký cho ngày đã qua.";
  if (workDate > addDays(today, MAX_ADVANCE_DAYS)) return `Chỉ đăng ký trước tối đa ${MAX_ADVANCE_DAYS} ngày.`;
  return null;
}

/**
 * Kiểm tra giới hạn sau khi cộng: giới hạn gốc + số đơn đã được duyệt cùng ngày + số xin thêm
 * không vượt trần hệ thống. Trả thông báo lỗi hoặc null.
 */
export function capacityCeilingError(baseLimit: number, approvedExtra: number, requested: number): string | null {
  const total = baseLimit + approvedExtra + requested;
  if (total > MAX_DAILY_CEILING) {
    const room = Math.max(0, MAX_DAILY_CEILING - baseLimit - approvedExtra);
    return `Tổng giới hạn không được vượt ${MAX_DAILY_CEILING} đơn/ngày. Bạn chỉ có thể xin thêm tối đa ${room} đơn.`;
  }
  return null;
}
