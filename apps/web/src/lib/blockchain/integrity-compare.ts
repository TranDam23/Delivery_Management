// So sánh dữ liệu đã băm (snapshot) với dữ liệu hiện tại trong database để phát hiện bị sửa.

import { BlockchainEventType } from "@delivery/shared";

/**
 * So sánh "bản chụp" (payload đã băm và neo lên chain) với dữ liệu đang nằm trong các bảng nghiệp vụ.
 * Mọi hàm ở đây là hàm thuần: chỉ so các trường THỰC SỰ có trong bản chụp, trường nào thiếu thì bỏ qua,
 * để các event cũ hoặc có payload khác dạng không bị báo lệch giả.
 */

export interface FieldDiff {
  field: string;
  /** Giá trị trong bản chụp đã neo lên chain. */
  snapshot: unknown;
  /** Giá trị hiện tại trong database. */
  current: unknown;
}

/** Dữ liệu đã lưu lúc tạo sự kiện. */
type Payload = Record<string, unknown>;

/** Hàng hóa hiện tại của đơn. */
export interface LiveOrderItem {
  item_name: string;
  item_type: string | null;
  quantity: number;
  weight: number | null;
  length: number | null;
  width: number | null;
  height: number | null;
  declared_value: number | null;
  note: string | null;
}

/** Thông tin đơn hiện tại. */
export interface LiveOrder {
  sender_id: string | null;
  receiver_id: string | null;
  pickup_address_id: string | null;
  delivery_address_id: string | null;
  pickup_warehouse_id: string | null;
  delivery_warehouse_id: string | null;
  service_type: string;
  cod_amount: number;
  total_fee: number;
  items: LiveOrderItem[];
}

/** Mốc giao hàng hiện tại. */
export interface LiveDeliveryEvent {
  delivery_id: string;
  event_time: string;
  location_lat: number | null;
  location_lng: number | null;
  note: string | null;
  image_url: string | null;
  status_code: string | null;
}

/** Sự kiện kho hiện tại. */
export interface LiveWarehouseEvent {
  warehouse_id: string;
  shipment_leg_id: string;
  event_type: string;
  event_time: string;
  note: string | null;
  package_condition: string | null;
  actual_weight_kg: number | null;
}

/** Thông tin người nhận xác nhận hiện tại. */
export interface LiveReceiverDelivery {
  received_at: string | null;
}

/** Trạng thái đơn mà một mốc trên chain buộc phải khớp với trạng thái của delivery event gốc. */
const STATUS_BOUND_EVENT_TYPES: ReadonlySet<string> = new Set([
  BlockchainEventType.PICKED_UP,
  BlockchainEventType.DELIVERING,
  BlockchainEventType.DELIVERED,
  BlockchainEventType.DELIVERY_FAILED,
  BlockchainEventType.RETURNING,
  BlockchainEventType.RETURNED,
]);

/** Kiểm tra payload có trường này không. */
function has(payload: Payload, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(payload, key);
}

/** Kiểm tra giá trị rỗng. */
function isBlank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

/** So sánh hai chuỗi, bỏ khoảng trắng thừa. */
function sameText(a: unknown, b: unknown): boolean {
  if (isBlank(a) && isBlank(b)) return true;
  return typeof a === "string" && typeof b === "string" && a.trim() === b.trim();
}

/** So sánh hai mã định danh, không phân biệt hoa thường. */
function sameId(a: unknown, b: unknown): boolean {
  if (isBlank(a) && isBlank(b)) return true;
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
}

/** So sánh hai số với sai số rất nhỏ. */
function sameNumber(a: unknown, b: unknown): boolean {
  if (isBlank(a) && isBlank(b)) return true;
  const left = Number(a);
  const right = Number(b);
  return Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) < 1e-6;
}

/**
 * Đổi chuỗi thời gian về mili giây. Postgres có thể trả "2026-11-19 12:00:00.123456+00" (dấu cách, múi giờ
 * thiếu phút, 6 chữ số lẻ) còn JSON trả "2026-11-19T12:00:00.123456+00:00"; chuẩn hóa để hai dạng so được với nhau.
 */
export function parseInstant(value: string): number {
  let normalized = value.trim().replace(" ", "T");
  normalized = normalized.replace(/([+-]\d{2})$/, "$1:00");
  normalized = normalized.replace(/\.(\d{3})\d+/, ".$1");
  return Date.parse(normalized);
}

/** So hai mốc thời gian đến mili giây, chấp nhận khác định dạng chuỗi. */
function sameInstant(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return isBlank(a) && isBlank(b);
  const left = parseInstant(a);
  const right = parseInstant(b);
  return Number.isFinite(left) && Number.isFinite(right) && left === right;
}

/** Thêm một khác biệt nếu điều kiện đúng. */
function pushIf(diffs: FieldDiff[], condition: boolean, field: string, snapshot: unknown, current: unknown): void {
  if (condition) diffs.push({ field, snapshot: snapshot ?? null, current: current ?? null });
}

/** Hàng hóa đã chuẩn hóa để so sánh. */
interface NormalizedItem {
  name: string;
  type: string | null;
  quantity: number;
  weight: number | null;
  length: number | null;
  width: number | null;
  height: number | null;
  declared: number | null;
  note: string | null;
}

/** Đổi về số làm tròn 2 chữ số, hoặc null. */
function num(value: unknown): number | null {
  if (isBlank(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : null;
}

/** Đổi về chuỗi đã cắt khoảng trắng, hoặc null. */
function text(value: unknown): string | null {
  return isBlank(value) ? null : String(value).trim();
}

/** Chuẩn hóa một mặt hàng. */
function normalizeItem(raw: Payload): NormalizedItem {
  return {
    name: text(raw.item_name) ?? "",
    type: text(raw.item_type),
    quantity: num(raw.quantity) ?? 1,
    weight: num(raw.weight),
    length: num(raw.length),
    width: num(raw.width),
    height: num(raw.height),
    declared: num(raw.declared_value),
    note: text(raw.note),
  };
}

/** Tạo khóa so sánh không phụ thuộc thứ tự hàng. */
function itemsKey(items: NormalizedItem[]): string[] {
  return items.map((item) => JSON.stringify(item)).sort();
}

/** Kiểm tra hai danh sách hàng hóa giống nhau. */
export function itemsEqual(snapshotItems: unknown, liveItems: LiveOrderItem[]): boolean {
  if (!Array.isArray(snapshotItems)) return false;
  const left = itemsKey(snapshotItems.map((item) => normalizeItem((item ?? {}) as Payload)));
  const right = itemsKey(liveItems.map((item) => normalizeItem(item as unknown as Payload)));
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** Liệt kê các trường của đơn khác với lúc tạo. */
export function compareOrderCreated(payload: Payload, live: LiveOrder): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  if (has(payload, "senderId")) pushIf(diffs, !sameId(payload.senderId, live.sender_id), "senderId", payload.senderId, live.sender_id);
  if (has(payload, "receiverId")) pushIf(diffs, !sameId(payload.receiverId, live.receiver_id), "receiverId", payload.receiverId, live.receiver_id);
  if (has(payload, "pickupAddressId")) pushIf(diffs, !sameId(payload.pickupAddressId, live.pickup_address_id), "pickupAddressId", payload.pickupAddressId, live.pickup_address_id);
  if (has(payload, "deliveryAddressId")) pushIf(diffs, !sameId(payload.deliveryAddressId, live.delivery_address_id), "deliveryAddressId", payload.deliveryAddressId, live.delivery_address_id);
  if (has(payload, "pickupWarehouseId")) pushIf(diffs, !sameId(payload.pickupWarehouseId, live.pickup_warehouse_id), "pickupWarehouseId", payload.pickupWarehouseId, live.pickup_warehouse_id);
  if (has(payload, "deliveryWarehouseId")) pushIf(diffs, !sameId(payload.deliveryWarehouseId, live.delivery_warehouse_id), "deliveryWarehouseId", payload.deliveryWarehouseId, live.delivery_warehouse_id);
  if (has(payload, "serviceType")) pushIf(diffs, !sameText(payload.serviceType, live.service_type), "serviceType", payload.serviceType, live.service_type);
  if (has(payload, "codAmount")) pushIf(diffs, !sameNumber(payload.codAmount, live.cod_amount), "codAmount", payload.codAmount, live.cod_amount);
  if (has(payload, "totalFee")) pushIf(diffs, !sameNumber(payload.totalFee, live.total_fee), "totalFee", payload.totalFee, live.total_fee);
  if (has(payload, "items")) pushIf(diffs, !itemsEqual(payload.items, live.items), "items", summarizeItems(payload.items), summarizeLiveItems(live.items));
  return diffs;
}

/** Tóm tắt danh sách hàng thành chuỗi dễ đọc. */
function summarizeItems(items: unknown): string {
  if (!Array.isArray(items)) return "không có";
  return items.map((item) => {
    const normalized = normalizeItem((item ?? {}) as Payload);
    return `${normalized.name} x${normalized.quantity}${normalized.weight !== null ? ` (${normalized.weight}kg)` : ""}`;
  }).join("; ");
}

/** Tóm tắt hàng hóa hiện tại. */
function summarizeLiveItems(items: LiveOrderItem[]): string {
  return summarizeItems(items as unknown[]);
}

/** Liệt kê khác biệt của mốc giao hàng. */
export function compareDeliveryEvent(payload: Payload, live: LiveDeliveryEvent, chainEventType: string): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  if (has(payload, "deliveryId")) pushIf(diffs, !sameId(payload.deliveryId, live.delivery_id), "deliveryId", payload.deliveryId, live.delivery_id);
  if (has(payload, "note")) pushIf(diffs, !sameText(payload.note, live.note), "note", payload.note, live.note);
  if (has(payload, "imageUrl")) pushIf(diffs, !sameText(payload.imageUrl, live.image_url), "imageUrl", payload.imageUrl, live.image_url);
  if (has(payload, "locationLat")) pushIf(diffs, !sameNumber(payload.locationLat, live.location_lat), "locationLat", payload.locationLat, live.location_lat);
  if (has(payload, "locationLng")) pushIf(diffs, !sameNumber(payload.locationLng, live.location_lng), "locationLng", payload.locationLng, live.location_lng);
  if (has(payload, "eventTime")) pushIf(diffs, !sameInstant(payload.eventTime, live.event_time), "eventTime", payload.eventTime, live.event_time);
  if (STATUS_BOUND_EVENT_TYPES.has(chainEventType) && live.status_code !== null) {
    pushIf(diffs, live.status_code !== chainEventType, "status", chainEventType, live.status_code);
  }
  return diffs;
}

/** Liệt kê khác biệt của sự kiện kho. */
export function compareWarehouseEvent(payload: Payload, live: LiveWarehouseEvent): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  if (has(payload, "warehouseId")) pushIf(diffs, !sameId(payload.warehouseId, live.warehouse_id), "warehouseId", payload.warehouseId, live.warehouse_id);
  if (has(payload, "shipmentLegId")) pushIf(diffs, !sameId(payload.shipmentLegId, live.shipment_leg_id), "shipmentLegId", payload.shipmentLegId, live.shipment_leg_id);
  if (has(payload, "warehouseEventType")) pushIf(diffs, !sameText(payload.warehouseEventType, live.event_type), "warehouseEventType", payload.warehouseEventType, live.event_type);
  if (has(payload, "packageCondition")) pushIf(diffs, !sameText(payload.packageCondition, live.package_condition), "packageCondition", payload.packageCondition, live.package_condition);
  if (has(payload, "actualWeightKg")) pushIf(diffs, !sameNumber(payload.actualWeightKg, live.actual_weight_kg), "actualWeightKg", payload.actualWeightKg, live.actual_weight_kg);
  if (has(payload, "note")) pushIf(diffs, !sameText(payload.note, live.note), "note", payload.note, live.note);
  if (has(payload, "eventTime")) pushIf(diffs, !sameInstant(payload.eventTime, live.event_time), "eventTime", payload.eventTime, live.event_time);
  return diffs;
}

/** Liệt kê khác biệt của xác nhận nhận hàng. */
export function compareReceiverConfirmation(payload: Payload, live: LiveReceiverDelivery): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  if (has(payload, "confirmedAt")) pushIf(diffs, !sameInstant(payload.confirmedAt, live.received_at), "confirmedAt", payload.confirmedAt, live.received_at);
  return diffs;
}

/** Nhãn tiếng Việt cho các trường để hiển thị trong báo cáo. */
export const FIELD_LABEL: Record<string, string> = {
  senderId: "Người gửi",
  receiverId: "Người nhận",
  pickupAddressId: "Địa chỉ lấy hàng",
  deliveryAddressId: "Địa chỉ giao hàng",
  pickupWarehouseId: "Kho lấy hàng",
  deliveryWarehouseId: "Kho giao cuối",
  serviceType: "Dịch vụ",
  codAmount: "Tiền COD",
  totalFee: "Phí vận chuyển",
  items: "Hàng hóa",
  deliveryId: "Bản ghi giao nhận",
  note: "Ghi chú",
  imageUrl: "Ảnh minh chứng",
  locationLat: "Vĩ độ",
  locationLng: "Kinh độ",
  eventTime: "Thời điểm sự kiện",
  status: "Trạng thái",
  warehouseId: "Kho",
  shipmentLegId: "Chặng vận chuyển",
  warehouseEventType: "Loại thao tác kho",
  packageCondition: "Tình trạng kiện",
  actualWeightKg: "Khối lượng thực tế",
  confirmedAt: "Thời điểm xác nhận nhận hàng",
  sourceMissing: "Dữ liệu nguồn",
};
