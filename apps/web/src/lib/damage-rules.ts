// Quy tắc xác định người chịu trách nhiệm khi hàng hư hỏng: người phụ trách ngay trước khâu phát hiện.

/** Khâu phát hiện hàng hư hỏng. */
export type DamageStage = "WAREHOUSE_INBOUND" | "PRE_PICKUP_HANDOVER" | "IN_DELIVERY" | "RECEIVER_REPORT";
/** Vai trò người chịu trách nhiệm. */
export type ResponsibleRole = "DELIVERY_STAFF" | "WAREHOUSE_STAFF";
/** Kết luận trách nhiệm. */
export type FaultStatus = "PENDING" | "CONFIRMED" | "CLEARED";

/** Nhãn khâu phát hiện. */
export const DAMAGE_STAGE_LABEL: Record<DamageStage, string> = {
  WAREHOUSE_INBOUND: "Kho phát hiện khi nhập kho",
  PRE_PICKUP_HANDOVER: "Shipper phát hiện khi nhận hàng ở kho",
  IN_DELIVERY: "Shipper báo hư hỏng khi đang giao",
  RECEIVER_REPORT: "Người nhận báo sau khi nhận hàng",
};

/** Nhãn kết luận trách nhiệm. */
export const FAULT_STATUS_LABEL: Record<FaultStatus, string> = {
  PENDING: "Chờ kết luận",
  CONFIRMED: "Đã xác nhận lỗi",
  CLEARED: "Đã miễn trách",
};

/** Nhãn vai trò chịu trách nhiệm. */
export const RESPONSIBLE_ROLE_LABEL: Record<ResponsibleRole, string> = {
  DELIVERY_STAFF: "Shipper / tài xế",
  WAREHOUSE_STAFF: "Nhân viên kho",
};

/** Mô tả vì sao người này chịu trách nhiệm, hiển thị cho người xử lý. */
export const RESPONSIBLE_REASON: Record<DamageStage, string> = {
  WAREHOUSE_INBOUND: "Người vận chuyển chặng trước, giao hàng đến kho trong tình trạng hư hỏng",
  PRE_PICKUP_HANDOVER: "Nhân viên kho cuối ghi nhận gần nhất, hàng đã hư hỏng trước khi shipper nhận",
  IN_DELIVERY: "Shipper đã nhận hàng từ kho và đang giữ hàng khi hư hỏng",
  RECEIVER_REPORT: "Shipper giao hàng cho người nhận",
};

/** Vai trò chịu trách nhiệm theo khâu phát hiện. */
export function responsibleRoleFor(stage: DamageStage): ResponsibleRole {
  return stage === "PRE_PICKUP_HANDOVER" ? "WAREHOUSE_STAFF" : "DELIVERY_STAFF";
}

/**
 * Khâu của báo cáo do shipper gửi: đã nhận hàng từ kho (đã ghi mốc bắt đầu giao) thì shipper đang giữ hàng
 * và tự chịu trách nhiệm; chưa nhận thì hư hỏng thuộc về kho.
 */
export function stageForShipperReport(hasStartedDelivery: boolean): DamageStage {
  return hasStartedDelivery ? "IN_DELIVERY" : "PRE_PICKUP_HANDOVER";
}

/** Mô tả hư hỏng tối thiểu (ký tự) khi shipper hoặc người nhận báo. */
export const MIN_DAMAGE_DESCRIPTION = 10;
/** Ghi chú kết luận trách nhiệm tối thiểu (ký tự). */
export const MIN_FAULT_NOTE = 5;
/** Số ảnh tối đa mỗi báo cáo. */
export const MAX_DAMAGE_IMAGES = 5;
