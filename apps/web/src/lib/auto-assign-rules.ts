// Quy tắc chọn shipper cho phân công tự động (hàm thuần, dễ kiểm thử).

import { shipperTypeAllows, type ShipperType } from "@/lib/shipper-ui";

/** Shipper ứng viên trong một kho. */
export interface ShipperCandidate {
  id: string;
  name: string;
  shipperType: ShipperType;
  /** Giới hạn đơn trong ngày đang áp dụng, đã cộng số đơn được duyệt thêm. */
  dailyLimit: number;
  /** Số chặng đã phân công hôm nay. */
  assignedToday: number;
}

/** Còn nhận được thêm bao nhiêu đơn hôm nay. */
export function remainingSlots(candidate: ShipperCandidate): number {
  return Math.max(0, candidate.dailyLimit - candidate.assignedToday);
}

/**
 * Chọn shipper đang có ít đơn nhất hôm nay trong số người đúng loại chặng và còn slot.
 * Hòa thì lấy người còn nhiều slot hơn, rồi theo tên để kết quả ổn định. Không còn ai thì trả null.
 */
export function pickShipper(candidates: ShipperCandidate[], legType: string): ShipperCandidate | null {
  const eligible = candidates.filter((candidate) => shipperTypeAllows(candidate.shipperType, legType) && remainingSlots(candidate) > 0);
  if (eligible.length === 0) return null;
  return [...eligible].sort((a, b) =>
    a.assignedToday - b.assignedToday
    || remainingSlots(b) - remainingSlots(a)
    || a.name.localeCompare(b.name, "vi")
    || a.id.localeCompare(b.id))[0]!;
}

/** Lý do không phân công được cho một nhóm chặng của một kho. */
export type BlockedReason = "NO_SHIPPER" | "NO_SLOT";

/** Phân biệt kho không có shipper phù hợp với kho có shipper nhưng đã hết slot. */
export function blockedReason(candidates: ShipperCandidate[], legType: string): BlockedReason {
  return candidates.some((candidate) => shipperTypeAllows(candidate.shipperType, legType)) ? "NO_SLOT" : "NO_SHIPPER";
}
