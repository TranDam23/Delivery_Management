// Quy tắc quyết định sự kiện kho nào được ghi lên blockchain.

import { BlockchainEventType } from "@delivery/shared";

/**
 * Nhập kho (IN_WAREHOUSE) và xuất kho trung chuyển (IN_TRANSIT) sinh ra rất nhiều event vì mỗi kho trên tuyến
 * thêm hai mốc. Mặc định hệ thống KHÔNG neo hai mốc này lên blockchain, chỉ neo các mốc quan trọng
 * (tạo đơn, lấy hàng, giao/thất bại, hoàn, hủy, người nhận xác nhận). Dữ liệu kho vẫn lưu đầy đủ trong database.
 * Đặt BLOCKCHAIN_ANCHOR_WAREHOUSE_EVENTS=true để neo lại các mốc kho.
 */
export function isWarehouseAnchoringEnabled(): boolean {
  return process.env.BLOCKCHAIN_ANCHOR_WAREHOUSE_EVENTS === "true";
}

/** Thông tin tối thiểu của một sự kiện kho. */
interface WarehouseEventShape {
  event_type: string;
  leg_type: string | null;
}

/**
 * Loại event blockchain tương ứng với một thao tác kho, bất kể có đang neo hay không.
 * Dùng để nhận diện các bản ghi Outbox kho đã tồn tại từ trước.
 */
export function legacyWarehouseChainType(row: WarehouseEventShape): string | null {
  if (row.event_type === "INBOUND") return BlockchainEventType.IN_WAREHOUSE;
  if (row.event_type === "OUTBOUND" && row.leg_type === "TRANSFER") return BlockchainEventType.IN_TRANSIT;
  return null;
}

/** Loại event cần neo cho một thao tác kho; null nếu thao tác này không được ghi lên chain. */
export function warehouseChainTypeToAnchor(row: WarehouseEventShape): string | null {
  return isWarehouseAnchoringEnabled() ? legacyWarehouseChainType(row) : null;
}
