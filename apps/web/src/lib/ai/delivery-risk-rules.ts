// Chấm điểm rủi ro giao trễ bằng quy tắc, không cần AI.

import { OrderStatusCode, ShipmentLegStatusCode, ShipmentLegType } from "@delivery/shared";
import { estimateDeliveryDate, type RouteZone } from "@/lib/tracking-estimate";

/**
 * Chấm điểm nguy cơ giao trễ bằng quy tắc xác định, không cần AI. Kết quả này là:
 *  - đầu vào (đã ẩn danh) cho Gemini để AI lập luận và đề xuất,
 *  - phương án dự phòng khi chưa có API key hoặc Gemini lỗi, nên trang gợi ý luôn dùng được.
 * Mọi kết quả chỉ là gợi ý, không đổi trạng thái hay phân công của đơn.
 */

export type RiskLevel = "low" | "medium" | "high";

/** Dữ liệu một chặng vận chuyển để chấm rủi ro. */
export interface RiskLegInput {
  legType: string;
  status: string;
  sequenceNo: number;
  isReturn: boolean;
  attemptNo: number;
  assignedStaffId: string | null;
  assignedAt: string | null;
  completedAt: string | null;
  updatedAt: string | null;
}

/** Dữ liệu một đơn để chấm rủi ro. */
export interface RiskOrderInput {
  id: string;
  trackingCode: string;
  serviceType: string;
  statusCode: string;
  statusName: string;
  createdAt: string;
  updatedAt: string;
  expectedDeliveryDate: string | null;
  zone: RouteZone | null;
  codAmount: number;
  legs: RiskLegInput[];
}

/** Tình trạng chặng giao cuối. */
export type LastMileState = "none" | "unassigned" | "assigned" | "in_progress" | "failed" | "completed";

/** Tiến độ chặng giao cuối. */
export interface LastMileProgress {
  state: LastMileState;
  attempts: number;
  hoursSinceAssigned: number | null;
}

/** Kết quả đánh giá rủi ro của một đơn. */
export interface RiskAssessment {
  orderId: string;
  trackingCode: string;
  statusCode: string;
  statusName: string;
  serviceType: string;
  etaAt: string | null;
  hoursToEta: number | null;
  /** Điểm theo quy tắc, 0 đến 100. */
  ruleScore: number;
  ruleLevel: RiskLevel;
  reasons: string[];
  actions: string[];
  lastMile: LastMileProgress;
  legsDone: number;
  legsTotal: number;
  hoursSinceUpdate: number;
}

/** Số mili giây trong một giờ. */
const HOUR_MS = 60 * 60 * 1000;

/** Đổi điểm rủi ro thành mức: từ 70 là cao, từ 40 là trung bình. */
export function riskLevelFromScore(score: number): RiskLevel {
  if (score >= 70) return "high";
  if (score >= 40) return "medium";
  return "low";
}

/** Số giờ giữa hai thời điểm. */
function hoursBetween(from: number, to: number): number {
  return (to - from) / HOUR_MS;
}

/** Làm tròn số giờ còn 1 chữ số thập phân. */
function roundHours(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Các chặng đi còn hiệu lực (không phải hoàn hàng, chưa hủy). */
function activeForwardLegs(order: RiskOrderInput): RiskLegInput[] {
  return order.legs.filter((leg) => !leg.isReturn && leg.status !== ShipmentLegStatusCode.CANCELLED);
}

/** Xác định tiến độ chặng giao cuối của đơn. */
export function lastMileProgress(order: RiskOrderInput, now: number): LastMileProgress {
  const lastMile = order.legs
    .filter((leg) => leg.legType === ShipmentLegType.LAST_MILE && !leg.isReturn && leg.status !== ShipmentLegStatusCode.CANCELLED)
    .sort((a, b) => b.sequenceNo - a.sequenceNo)[0];
  if (!lastMile) return { state: "none", attempts: 0, hoursSinceAssigned: null };

  let state: LastMileState;
  if (lastMile.status === ShipmentLegStatusCode.COMPLETED) state = "completed";
  else if (lastMile.status === ShipmentLegStatusCode.FAILED) state = "failed";
  else if (lastMile.status === ShipmentLegStatusCode.IN_PROGRESS) state = "in_progress";
  else if (lastMile.assignedStaffId) state = "assigned";
  else state = "unassigned";

  const assignedAt = lastMile.assignedAt ? Date.parse(lastMile.assignedAt) : NaN;
  return {
    state,
    attempts: Math.max(0, lastMile.attemptNo - (state === "failed" ? 0 : 1)),
    hoursSinceAssigned: Number.isFinite(assignedAt) ? roundHours(Math.max(0, hoursBetween(assignedAt, now))) : null,
  };
}

/** Chấm điểm một đơn. `now` truyền vào để kiểm thử được. */
export function assessOrderByRules(order: RiskOrderInput, now: number): RiskAssessment {
  const eta = estimateDeliveryDate(order.createdAt, order.serviceType, order.expectedDeliveryDate, order.zone).date;
  const etaTime = eta ? Date.parse(eta) : NaN;
  const createdTime = Date.parse(order.createdAt);
  const updatedTime = Date.parse(order.updatedAt);
  const hoursToEta = Number.isFinite(etaTime) ? roundHours(hoursBetween(now, etaTime)) : null;
  const hoursSinceUpdate = Number.isFinite(updatedTime) ? roundHours(Math.max(0, hoursBetween(updatedTime, now))) : 0;
  const lastMile = lastMileProgress(order, now);

  const forward = activeForwardLegs(order);
  const legsDone = forward.filter((leg) => leg.status === ShipmentLegStatusCode.COMPLETED).length;
  const legsTotal = forward.length;

  let score = 0;
  const reasons: string[] = [];
  const actions: string[] = [];

  if (hoursToEta !== null) {
    if (hoursToEta < 0) {
      score += 60 + Math.min(30, Math.abs(hoursToEta) / 2);
      reasons.push(`Đã quá thời gian giao dự kiến khoảng ${Math.ceil(Math.abs(hoursToEta))} giờ.`);
      actions.push("Ưu tiên xử lý đơn này trước các đơn còn hạn.");
    } else if (hoursToEta < 6) {
      score += 35;
      reasons.push(`Chỉ còn khoảng ${Math.max(1, Math.floor(hoursToEta))} giờ tới hạn giao dự kiến.`);
    } else if (hoursToEta < 12) {
      score += 25;
      reasons.push(`Còn khoảng ${Math.floor(hoursToEta)} giờ tới hạn giao dự kiến.`);
    } else if (hoursToEta < 24) {
      score += 12;
    }
  }

  if (lastMile.state === "unassigned") {
    if (hoursToEta === null || hoursToEta < 24) {
      score += 20;
      reasons.push("Chặng giao cuối chưa được phân công shipper.");
      actions.push("Phân công shipper cho chặng giao cuối.");
    }
  } else if (lastMile.state === "assigned" && lastMile.hoursSinceAssigned !== null && lastMile.hoursSinceAssigned > 6) {
    score += 10;
    reasons.push(`Shipper nhận chặng giao cuối ${Math.floor(lastMile.hoursSinceAssigned)} giờ trước nhưng chưa bắt đầu giao.`);
    actions.push("Liên hệ shipper kiểm tra tiến độ hoặc cân nhắc phân công lại.");
  } else if (lastMile.state === "failed") {
    score += 25;
    reasons.push("Lần giao gần nhất không thành công.");
    actions.push("Liên hệ người nhận để hẹn lại và xem xét giao lại hoặc hoàn hàng.");
  }

  if (lastMile.attempts >= 1) {
    score += Math.min(30, lastMile.attempts * 15);
    reasons.push(`Đã giao thất bại ${lastMile.attempts} lần.`);
  }

  if (order.statusCode === OrderStatusCode.DELIVERY_FAILED || order.statusCode === OrderStatusCode.REDELIVERY) {
    score += 15;
  }

  if (hoursSinceUpdate > 24) {
    score += 20;
    reasons.push(`Chưa có cập nhật mới trong ${Math.floor(hoursSinceUpdate)} giờ.`);
    actions.push("Kiểm tra đơn có đang bị giữ ở kho hoặc chặng nào không.");
  } else if (hoursSinceUpdate > 12) {
    score += 10;
  }

  // Tiến độ chậm so với thời gian đã trôi qua của toàn hành trình.
  if (Number.isFinite(etaTime) && Number.isFinite(createdTime) && etaTime > createdTime && legsTotal > 0) {
    const elapsedRatio = Math.min(1, Math.max(0, (now - createdTime) / (etaTime - createdTime)));
    const doneRatio = legsDone / legsTotal;
    if (elapsedRatio - doneRatio > 0.3) {
      score += 15;
      reasons.push(`Mới hoàn thành ${legsDone}/${legsTotal} chặng trong khi đã qua ${Math.round(elapsedRatio * 100)}% thời gian dự kiến.`);
    }
  }

  const ruleScore = Math.max(0, Math.min(100, Math.round(score)));
  const ruleLevel = riskLevelFromScore(ruleScore);
  if (reasons.length === 0) reasons.push("Tiến độ phù hợp với thời gian giao dự kiến.");
  if (actions.length === 0 && ruleLevel !== "low") actions.push("Theo dõi sát tiến độ đơn này.");

  return {
    orderId: order.id,
    trackingCode: order.trackingCode,
    statusCode: order.statusCode,
    statusName: order.statusName,
    serviceType: order.serviceType,
    etaAt: eta,
    hoursToEta,
    ruleScore,
    ruleLevel,
    reasons: reasons.slice(0, 4),
    actions: actions.slice(0, 3),
    lastMile,
    legsDone,
    legsTotal,
    hoursSinceUpdate,
  };
}

/** Phân nhóm tiền thu hộ. */
export function codBucket(amount: number): "none" | "under_1m" | "1m_to_5m" | "over_5m" {
  if (!(amount > 0)) return "none";
  if (amount < 1_000_000) return "under_1m";
  if (amount <= 5_000_000) return "1m_to_5m";
  return "over_5m";
}
