/** Các thông số vận hành Admin được phép chỉnh trên giao diện (lưu trong bảng system_settings). */
export interface SettingDefinition {
  key: string;
  label: string;
  description: string;
  unit: string;
  group: "Giao hàng" | "Cảnh báo" | "COD";
  min: number;
  max: number;
  /** Giá trị mặc định mà code dùng khi chưa có dòng cấu hình. */
  fallback: number;
  integer: boolean;
}

/** Danh sách cài đặt ADMIN được sửa, kèm giới hạn giá trị. */
export const SETTING_DEFINITIONS: SettingDefinition[] = [
  { key: "MAX_DELIVERY_ATTEMPTS", label: "Số lần giao tối đa", description: "Sau số lần giao thất bại này, đơn tự chuyển sang tuyến hoàn về người gửi.", unit: "lần", group: "Giao hàng", min: 1, max: 10, fallback: 3, integer: true },
  { key: "RETURN_WINDOW_DAYS", label: "Thời hạn yêu cầu trả hàng", description: "Số ngày người nhận được yêu cầu trả hàng kể từ khi giao thành công.", unit: "ngày", group: "Giao hàng", min: 1, max: 30, fallback: 3, integer: true },
  { key: "OVERDUE_LOCK_ENABLED", label: "Tự gửi email và khóa đơn quá hạn", description: "1 là bật, 0 là tắt. Khi bật, đơn quá hạn giao được gửi email cho người gửi, người nhận và bị khóa sau thời gian ân hạn.", unit: "0/1", group: "Giao hàng", min: 0, max: 1, fallback: 1, integer: true },
  { key: "OVERDUE_LOCK_GRACE_HOURS", label: "Ân hạn trước khi khóa đơn quá hạn", description: "Số giờ kể từ khi gửi email quá hạn đến khi đơn bị khóa.", unit: "giờ", group: "Giao hàng", min: 0, max: 168, fallback: 24, integer: true },
  { key: "SHIPPER_DAILY_ASSIGNMENT_LIMIT", label: "Giới hạn đơn mỗi shipper mỗi ngày", description: "Mặc định cho mọi shipper; từng shipper có thể được đặt giới hạn riêng ở trang chi tiết người dùng.", unit: "đơn", group: "Giao hàng", min: 1, max: 500, fallback: 20, integer: true },
  { key: "STUCK_STATUS_HOURS", label: "Ngưỡng đơn bị giữ quá lâu", description: "Đơn chưa kết thúc mà không có cập nhật nào quá số giờ này sẽ sinh cảnh báo.", unit: "giờ", group: "Cảnh báo", min: 1, max: 720, fallback: 24, integer: true },
  { key: "DISPATCH_WARNING_LIMIT", label: "Số lần cảnh báo trước khi báo đỏ", description: "Đơn bị cảnh báo điều phối viên đủ số lần này mà chưa giải quyết sẽ thành cảnh báo đỏ cho Admin.", unit: "lần", group: "Cảnh báo", min: 1, max: 10, fallback: 3, integer: true },
  { key: "ALERT_RENOTIFY_HOURS", label: "Nhắc lại cảnh báo chưa xử lý", description: "Cứ mỗi số giờ này, cảnh báo chưa được xử lý được nhắc lại cho người phụ trách.", unit: "giờ", group: "Cảnh báo", min: 1, max: 168, fallback: 12, integer: true },
  { key: "ALERT_SCAN_INTERVAL_MINUTES", label: "Chu kỳ quét cảnh báo khi mở trang", description: "Khoảng tối thiểu giữa hai lần quét cảnh báo do người dùng mở trang kích hoạt.", unit: "phút", group: "Cảnh báo", min: 1, max: 1440, fallback: 10, integer: true },
  { key: "CASH_HANDOVER_DEADLINE_HOURS", label: "Hạn nộp tiền COD của shipper", description: "Shipper giữ tiền COD đã thu quá số giờ này mà chưa nộp về bưu cục sẽ bị cảnh báo.", unit: "giờ", group: "COD", min: 1, max: 720, fallback: 24, integer: true },
  { key: "COD_FEE_PERCENT", label: "Phí dịch vụ thu hộ COD", description: "Phần trăm trên tiền COD, khấu trừ khi chuyển trả người gửi. Đặt 0 nếu không thu phí.", unit: "%", group: "COD", min: 0, max: 20, fallback: 0, integer: false },
  { key: "COD_FEE_MIN", label: "Phí thu hộ COD tối thiểu", description: "Mức phí tối thiểu mỗi đơn khi phí dịch vụ COD lớn hơn 0.", unit: "đồng", group: "COD", min: 0, max: 1_000_000, fallback: 0, integer: true },
];

/** Tìm định nghĩa cài đặt theo khóa. */
export function findSettingDefinition(key: string): SettingDefinition | undefined {
  return SETTING_DEFINITIONS.find((definition) => definition.key === key);
}

/** Kiểm tra giá trị Admin nhập: trả thông báo lỗi hoặc null nếu hợp lệ. */
export function validateSettingValue(definition: SettingDefinition, value: number): string | null {
  if (!Number.isFinite(value)) return "Giá trị phải là một số.";
  if (definition.integer && !Number.isInteger(value)) return "Giá trị phải là số nguyên.";
  if (value < definition.min || value > definition.max) {
    return `Giá trị phải từ ${definition.min.toLocaleString("vi-VN")} đến ${definition.max.toLocaleString("vi-VN")} ${definition.unit}.`;
  }
  return null;
}
