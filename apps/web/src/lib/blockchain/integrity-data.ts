// Đọc toàn bộ dữ liệu liên quan của các đơn để đối chiếu với blockchain.

import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getBlockchainReadOnlyContract } from "@/lib/blockchain/provider";
import { relationValue } from "@/lib/order-ui";
import type {
  AppliedCorrection,
  ChainEvent,
  DeliveryEventRow,
  OrderBundle,
  OutboxEvent,
  ReceiverDeliveryRow,
  WarehouseEventRow,
} from "@/lib/blockchain/integrity-analysis";
import type { LiveOrderItem } from "@/lib/blockchain/integrity-compare";

/** Client Supabase dùng khóa service. */
type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

/** Số mã đơn tối đa trong một truy vấn. */
const ID_CHUNK = 100;

/** Các cột của đơn cần đọc. */
export const ORDER_COLUMNS = `id, tracking_code, created_at, created_by, sender_id, receiver_id, pickup_address_id, delivery_address_id,
  pickup_warehouse_id, delivery_warehouse_id, service_type, cod_amount, total_fee, order_statuses(code)`;

/** Một dòng đơn hàng đọc từ database. */
export interface OrderRowForBundle {
  id: string;
  tracking_code: string;
  created_at: string;
  created_by: string | null;
  sender_id: string | null;
  receiver_id: string | null;
  pickup_address_id: string | null;
  delivery_address_id: string | null;
  pickup_warehouse_id: string | null;
  delivery_warehouse_id: string | null;
  service_type: string;
  cod_amount: number;
  total_fee: number;
  order_statuses: { code: string } | { code: string }[] | null;
}

/** Chia danh sách thành các phần nhỏ để truy vấn. */
function chunked<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += ID_CHUNK) out.push(items.slice(index, index + ID_CHUNK));
  return out;
}

/** Gom các dòng theo mã đơn. */
function group<T extends { order_id: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.order_id) ?? [];
    list.push(row);
    map.set(row.order_id, list);
  }
  return map;
}

/** Lấy loại mốc trên chain đã lưu trong kết quả idempotency. */
function chainEventTypeOf(idempotencyResult: unknown): string | null {
  if (typeof idempotencyResult !== "object" || idempotencyResult === null) return null;
  const value = (idempotencyResult as Record<string, unknown>).chain_event_type;
  return typeof value === "string" ? value : null;
}

/** Tải dữ liệu nghiệp vụ và Outbox của nhiều đơn cùng lúc rồi gom thành từng bộ cho từng đơn. Chỉ đọc. */
export async function loadOrderBundles(db: ServiceClient, orders: OrderRowForBundle[]): Promise<Map<string, OrderBundle>> {
  const ids = orders.map((order) => order.id);
  const outbox: Array<OutboxEvent & { order_id: string }> = [];
  const deliveryRows: Array<DeliveryEventRow & { order_id: string }> = [];
  const warehouseRows: Array<WarehouseEventRow & { order_id: string }> = [];
  const receiverRows: Array<ReceiverDeliveryRow & { order_id: string }> = [];
  const itemRows: Array<LiveOrderItem & { order_id: string }> = [];
  const audits = new Map<string, { count: number; lastAt: string | null }>();
  const correctionRows: Array<AppliedCorrection & { order_id: string }> = [];

  for (const chunk of chunked(ids)) {
    const [events, deliveries, warehouses, receivers, items, auditRows] = await Promise.all([
      db.from("blockchain_events")
        .select("id, order_id, event_type, event_data_hash, event_payload, performed_by, delivery_event_id, transaction_hash, block_number, tx_status, created_at, late_anchor")
        .in("order_id", chunk),
      db.from("delivery_events")
        .select("id, order_id, delivery_id, event_time, location_lat, location_lng, note, image_url, performed_by, idempotency_result, order_statuses!delivery_events_status_id_fkey(code, name)")
        .in("order_id", chunk),
      db.from("warehouse_events")
        .select("id, order_id, warehouse_id, shipment_leg_id, event_type, event_time, note, package_condition, actual_weight_kg, performed_by, attempt_no, shipment_legs(leg_type, is_return, sequence_no), warehouses!warehouse_events_warehouse_id_fkey(name)")
        .in("order_id", chunk),
      db.from("deliveries").select("id, order_id, received_at").in("order_id", chunk).not("received_at", "is", null),
      db.from("order_items").select("order_id, item_name, item_type, quantity, weight, length, width, height, declared_value, note").in("order_id", chunk),
      db.from("audit_logs").select("entity_id, created_at").eq("action", "ORDER_UPDATED").eq("entity_type", "order").in("entity_id", chunk),
    ]);
    for (const result of [events, deliveries, warehouses, receivers, items, auditRows]) {
      if (result.error) throw new Error(result.error.message);
    }
    // Bảng điều chỉnh có thể chưa tồn tại nếu chưa chạy migration: bỏ qua thay vì làm hỏng lượt quét.
    const applied = await (db as unknown as { from: (table: string) => { select: (columns: string) => { eq: (column: string, value: string) => { in: (column: string, values: string[]) => Promise<{ data: Array<{ id: string; order_id: string; target_table: string; target_id: string; field_changes: Record<string, unknown>; applied_at: string | null }> | null; error: { message: string } | null }> } } } })
      .from("data_corrections").select("id, order_id, target_table, target_id, field_changes, applied_at").eq("status", "applied").in("order_id", chunk);
    if (!applied.error) {
      for (const row of applied.data ?? []) {
        correctionRows.push({ id: row.id, order_id: row.order_id, target_table: row.target_table, target_id: row.target_id, fields: Object.keys(row.field_changes ?? {}), applied_at: row.applied_at });
      }
    }

    for (const row of events.data ?? []) outbox.push(row as unknown as OutboxEvent & { order_id: string });
    for (const row of deliveries.data ?? []) {
      const status = relationValue(row.order_statuses as { code: string; name: string } | { code: string; name: string }[] | null);
      deliveryRows.push({
        id: row.id,
        order_id: row.order_id,
        delivery_id: row.delivery_id,
        event_time: row.event_time,
        location_lat: row.location_lat,
        location_lng: row.location_lng,
        note: row.note,
        image_url: row.image_url,
        status_code: status?.code ?? null,
        status_name: status?.name ?? null,
        performed_by: row.performed_by,
        chain_event_type: chainEventTypeOf(row.idempotency_result),
      });
    }
    for (const row of warehouses.data ?? []) {
      const leg = relationValue(row.shipment_legs as { leg_type: string; is_return: boolean; sequence_no: number } | { leg_type: string; is_return: boolean; sequence_no: number }[] | null);
      const warehouse = relationValue(row.warehouses as { name: string } | { name: string }[] | null);
      warehouseRows.push({
        id: row.id,
        order_id: row.order_id,
        warehouse_id: row.warehouse_id,
        shipment_leg_id: row.shipment_leg_id,
        event_type: row.event_type,
        event_time: row.event_time,
        note: row.note,
        package_condition: row.package_condition,
        actual_weight_kg: row.actual_weight_kg === null ? null : Number(row.actual_weight_kg),
        leg_type: leg?.leg_type ?? null,
        is_return: Boolean(leg?.is_return),
        warehouse_name: warehouse?.name ?? null,
        performed_by: row.performed_by,
        attempt_no: row.attempt_no,
        sequence_no: leg?.sequence_no ?? null,
      });
    }
    for (const row of receivers.data ?? []) receiverRows.push({ id: row.id, order_id: row.order_id, received_at: row.received_at });
    for (const row of items.data ?? []) {
      itemRows.push({
        order_id: row.order_id,
        item_name: row.item_name,
        item_type: row.item_type,
        quantity: row.quantity,
        weight: row.weight === null ? null : Number(row.weight),
        length: row.length === null ? null : Number(row.length),
        width: row.width === null ? null : Number(row.width),
        height: row.height === null ? null : Number(row.height),
        declared_value: row.declared_value === null ? null : Number(row.declared_value),
        note: row.note,
      });
    }
    for (const row of auditRows.data ?? []) {
      const current = audits.get(row.entity_id) ?? { count: 0, lastAt: null };
      current.count += 1;
      if (!current.lastAt || row.created_at > current.lastAt) current.lastAt = row.created_at;
      audits.set(row.entity_id, current);
    }
  }

  const outboxByOrder = group(outbox);
  const deliveryByOrder = group(deliveryRows);
  const warehouseByOrder = group(warehouseRows);
  const receiverByOrder = group(receiverRows);
  const itemsByOrder = group(itemRows);

  const bundles = new Map<string, OrderBundle>();
  for (const order of orders) {
    bundles.set(order.id, {
      order: {
        id: order.id,
        tracking_code: order.tracking_code,
        created_at: order.created_at,
        created_by: order.created_by,
        status_code: relationValue(order.order_statuses)?.code ?? "UNKNOWN",
        sender_id: order.sender_id,
        receiver_id: order.receiver_id,
        pickup_address_id: order.pickup_address_id,
        delivery_address_id: order.delivery_address_id,
        pickup_warehouse_id: order.pickup_warehouse_id,
        delivery_warehouse_id: order.delivery_warehouse_id,
        service_type: order.service_type,
        cod_amount: Number(order.cod_amount),
        total_fee: Number(order.total_fee),
        items: (itemsByOrder.get(order.id) ?? []).map((item) => ({
          item_name: item.item_name, item_type: item.item_type, quantity: item.quantity, weight: item.weight, length: item.length,
          width: item.width, height: item.height, declared_value: item.declared_value, note: item.note,
        })),
      },
      outbox: (outboxByOrder.get(order.id) ?? []).sort((a, b) => a.created_at.localeCompare(b.created_at)),
      deliveryEvents: deliveryByOrder.get(order.id) ?? [],
      warehouseEvents: warehouseByOrder.get(order.id) ?? [],
      receiverDeliveries: receiverByOrder.get(order.id) ?? [],
      orderUpdateAudits: audits.get(order.id) ?? { count: 0, lastAt: null },
      // order_id chỉ dùng để lọc, không đưa vào dữ liệu trả về.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      corrections: correctionRows.filter((row) => row.order_id === order.id).map(({ order_id: _orderId, ...correction }) => correction),
    });
  }
  return bundles;
}

/** Đọc toàn bộ sự kiện của một đơn trên smart contract (chỉ đọc, không tốn phí). */
export async function fetchChainEvents(trackingCode: string): Promise<ChainEvent[]> {
  const events = await getBlockchainReadOnlyContract().getEvents(trackingCode);
  return events.map((event) => ({
    eventId: event.eventId.toLowerCase(),
    eventType: event.eventType,
    performedBy: event.performedBy,
    eventDataHash: event.eventDataHash.toLowerCase(),
    timestamp: Number(event.timestamp),
  }));
}
