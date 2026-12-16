// Kiểu dữ liệu cảnh báo, thông báo, nhật ký và phản hồi API.

import type { AlertStatus, NotificationType } from "../enums";

/** Cảnh báo. */
export interface Alert {
  id: string;
  order_id: string | null;
  alert_type: string;
  title: string;
  message: string;
  details: Record<string, unknown> | null;
  detected_at: string;
  status: AlertStatus;
  resolved_at: string | null;
  resolved_by: string | null;
  created_at: string;
}

/** Thông báo. */
export interface Notification {
  id: string;
  user_id: string;
  order_id: string | null;
  type: NotificationType;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
  read_at: string | null;
}

/** Nhật ký thao tác. */
export interface AuditLog {
  id: string;
  user_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
}

/** Cài đặt hệ thống. */
export interface SystemSetting {
  id: string;
  key: string;
  value: string | null;
  description: string | null;
  updated_at: string;
}

/** Định dạng phản hồi API. */
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

/** Kết quả phân trang. */
export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
