// Định nghĩa các trường được phép điều chỉnh và mức rủi ro.

import { z } from "zod";
import { OrderStatusCode } from "@delivery/shared";

/** Dùng chung cho giao diện và máy chủ: bảng/cột được phép điều chỉnh, nhóm lý do và đánh giá mức rủi ro. */
export type CorrectionTable = "orders" | "delivery_events" | "warehouse_events" | "cod_transactions";
/** Kiểu của trường được sửa. */
export type FieldKind = "status" | "number" | "text" | "datetime" | "condition";

/** Mô tả một trường được sửa. */
export interface CorrectionField {
  label: string;
  kind: FieldKind;
}

/** Tên tiếng Việt của bảng dữ liệu. */
export const CORRECTION_TABLE_LABEL: Record<CorrectionTable, string> = {
  orders: "Đơn hàng",
  delivery_events: "Sự kiện giao nhận",
  warehouse_events: "Sự kiện kho",
  cod_transactions: "Giao dịch COD",
};

/** Các cột được phép điều chỉnh. Khớp với danh sách trong hàm request_data_correction của database. */
export const CORRECTION_FIELDS: Record<CorrectionTable, Record<string, CorrectionField>> = {
  orders: {
    status_code: { label: "Trạng thái đơn", kind: "status" },
    cod_amount: { label: "Tiền COD (đ)", kind: "number" },
    total_fee: { label: "Phí vận chuyển (đ)", kind: "number" },
  },
  delivery_events: {
    note: { label: "Ghi chú", kind: "text" },
    event_time: { label: "Thời điểm xảy ra", kind: "datetime" },
  },
  warehouse_events: {
    note: { label: "Ghi chú", kind: "text" },
    event_time: { label: "Thời điểm xảy ra", kind: "datetime" },
    package_condition: { label: "Tình trạng kiện", kind: "condition" },
    actual_weight_kg: { label: "Cân nặng thực tế (kg)", kind: "number" },
  },
  cod_transactions: {
    amount: { label: "Số tiền COD đã thu (đ)", kind: "number" },
  },
};

/** Các nhóm lý do điều chỉnh. */
export const CORRECTION_CATEGORIES = ["DATA_ENTRY_ERROR", "SYSTEM_ERROR", "CUSTOMER_REQUEST", "DISPUTE_RESOLUTION", "OTHER"] as const;
/** Kiểu nhóm lý do. */
export type CorrectionCategory = (typeof CORRECTION_CATEGORIES)[number];

/** Tên tiếng Việt của nhóm lý do. */
export const CORRECTION_CATEGORY_LABEL: Record<CorrectionCategory, string> = {
  DATA_ENTRY_ERROR: "Nhập sai dữ liệu",
  SYSTEM_ERROR: "Lỗi hệ thống",
  CUSTOMER_REQUEST: "Khách hàng yêu cầu",
  DISPUTE_RESOLUTION: "Giải quyết khiếu nại",
  OTHER: "Lý do khác",
};

/** Tên trạng thái của yêu cầu. */
export const CORRECTION_STATUS_LABEL: Record<string, string> = {
  pending: "Chờ duyệt",
  applying: "Đang áp dụng",
  applied: "Đã áp dụng",
  rejected: "Đã từ chối",
};

/** Số ký tự tối thiểu của lý do. */
export const MIN_REASON_LENGTH = 20;

/** Kiểm tra dữ liệu yêu cầu điều chỉnh. */
export const correctionRequestSchema = z.object({
  orderId: z.string().uuid(),
  targetTable: z.enum(["orders", "delivery_events", "warehouse_events", "cod_transactions"]),
  targetId: z.string().uuid(),
  changes: z.record(z.string(), z.union([z.string().max(500), z.number().finite()])),
  category: z.enum(CORRECTION_CATEGORIES),
  reason: z.string().trim().min(MIN_REASON_LENGTH, `Lý do phải có ít nhất ${MIN_REASON_LENGTH} ký tự để người duyệt hiểu rõ.`).max(1000),
});

/** Các trạng thái kết thúc của đơn. */
const TERMINAL_STATUSES: string[] = [OrderStatusCode.DELIVERED, OrderStatusCode.RETURNED, OrderStatusCode.CANCELLED];

/** Đánh giá rủi ro của một điều chỉnh. */
export interface CorrectionRisk {
  highRisk: boolean;
  reasons: string[];
}

/**
 * Điều chỉnh rủi ro cao: đụng tới tiền (COD, phí, số tiền đã thu) hoặc đưa đơn vào/ra khỏi trạng thái kết thúc.
 * Điều chỉnh rủi ro cao của Admin cần Admin khác duyệt (nếu có); mọi yêu cầu của điều phối viên luôn cần Admin duyệt.
 */
export function assessCorrectionRisk(table: CorrectionTable, changes: Record<string, unknown>, oldValues: Record<string, unknown>): CorrectionRisk {
  const reasons: string[] = [];
  if (table === "cod_transactions" && "amount" in changes) reasons.push("thay đổi số tiền COD đã thu");
  if (table === "orders") {
    if ("cod_amount" in changes) reasons.push("thay đổi tiền COD của đơn");
    if ("total_fee" in changes) reasons.push("thay đổi phí vận chuyển");
    if ("status_code" in changes) {
      const next = String(changes.status_code);
      const previous = String(oldValues.status_code ?? "");
      if (TERMINAL_STATUSES.includes(next) || TERMINAL_STATUSES.includes(previous)) reasons.push("đổi trạng thái liên quan đến đơn đã kết thúc (giao thành công, hoàn, hủy)");
    }
  }
  return { highRisk: reasons.length > 0, reasons };
}

/** Cần người duyệt thứ hai khi do điều phối viên gửi hoặc rủi ro cao. */
export function requiresSecondApproval(requesterRole: string, risk: CorrectionRisk): boolean {
  return requesterRole === "DISPATCHER" || risk.highRisk;
}

/** Một yêu cầu điều chỉnh để hiển thị. */
export interface CorrectionItem {
  id: string;
  orderId: string;
  trackingCode: string;
  targetTable: CorrectionTable;
  targetId: string;
  fieldChanges: Record<string, unknown>;
  oldValues: Record<string, unknown>;
  newValues: Record<string, unknown> | null;
  category: CorrectionCategory;
  reason: string;
  status: string;
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  requiresSecondApproval: boolean;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  singleAdminOverride: boolean;
  appliedAt: string | null;
}

/** Một sự cố toàn vẹn dữ liệu. */
export interface IncidentItem {
  id: string;
  orderId: string;
  trackingCode: string;
  findingCode: string;
  eventType: string | null;
  severity: string;
  message: string;
  diffs: Array<{ field: string; snapshot: unknown; current: unknown }>;
  status: "open" | "reverted" | "acknowledged";
  recurrence: number;
  firstDetectedAt: string;
  lastDetectedAt: string;
  revertedAt: string | null;
  acknowledgedByName: string | null;
  acknowledgedAt: string | null;
  acknowledgeNote: string | null;
}

/** Tên trạng thái sự cố. */
export const INCIDENT_STATUS_LABEL: Record<IncidentItem["status"], string> = {
  open: "Đang tồn tại",
  reverted: "Đã hoàn tác dữ liệu (vẫn lưu vết)",
  acknowledged: "Đã tiếp nhận và ghi chú",
};
