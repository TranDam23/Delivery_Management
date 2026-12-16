// Quét đơn hàng để sinh cảnh báo giao trễ, kẹt trạng thái và sai quy trình.

import { after } from "next/server";
import { OrderStatusCode, RoleCode } from "@delivery/shared";
import { shipperTypeAllows, type ShipperType } from "@/lib/shipper-ui";
import { relationValue } from "@/lib/order-ui";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { runIntegrityPass } from "@/lib/integrity-incidents";
import { processOverdueOrders, type OverdueResult } from "@/lib/overdue-orders";
import { estimateDeliveryDate, routeZone, type ZoneWarehouse } from "@/lib/tracking-estimate";

/** Khóa lưu thời điểm quét gần nhất. */
const LAST_SCAN_KEY = "ALERT_LAST_SCAN";

/** Các loại cảnh báo. */
export const ALERT_TYPE = {
  LATE: "DELIVERY_LATE",
  STUCK: "STUCK_STATUS",
  INVALID_FLOW: "INVALID_STATUS_FLOW",
  /** Shipper giữ tiền COD đã thu quá hạn mà chưa nộp về bưu cục. */
  CASH_OVERDUE: "CASH_OVERDUE",
  /** Chặng lấy hàng/giao cuối đang chờ ở kho không có shipper phù hợp nào. */
  NO_SHIPPER: "NO_SHIPPER",
} as const;

/** Số lượng phát hiện sau một lượt quét. */
export interface AlertScanResult {
  scanned: number;
  late: number;
  stuck: number;
  invalidFlow: number;
  /** Cảnh báo tiền COD quá hạn nộp mới sinh ra. */
  cashOverdue: number;
  noShipper: number;
  resolved: number;
  /** Số cảnh báo chưa giải quyết được nhắc lại trong lần quét này. */
  renotified: number;
  /** Số đơn được kiểm tra toàn vẹn dữ liệu (chỉ database) trong lần quét này, và số sự cố mới/mở lại/đã hoàn tác. */
  integrity: { scanned: number; created: number; reopened: number; reverted: number } | null;
  /** Đơn quá hạn giao: hồ sơ mới, đã gửi email, đã khóa trong lượt này. */
  overdue: OverdueResult | null;
}

/** Thông tin đơn cần để quét. */
interface ScanOrder {
  id: string;
  tracking_code: string;
  service_type: string;
  created_at: string;
  updated_at: string;
  expected_delivery_date: string | null;
  order_statuses: { code: string; name: string } | { code: string; name: string }[] | null;
  pickup_warehouse: ZoneWarehouse | ZoneWarehouse[] | null;
  delivery_warehouse: ZoneWarehouse | ZoneWarehouse[] | null;
}

/** Các trạng thái kết thúc, không cần cảnh báo. */
const FINAL_STATUS_CODES: string[] = [OrderStatusCode.DELIVERED, OrderStatusCode.RETURNED, OrderStatusCode.CANCELLED];
/** Số đơn tối đa mỗi lượt quét. */
const MAX_ORDERS_PER_SCAN = 3000;
/** Số ngày gần đây được kiểm tra sai quy trình. */
const INVALID_FLOW_WINDOW_DAYS = 14;

/** Chia danh sách thành phần nhỏ. */
function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

/** Đọc một cài đặt dạng số, không có thì dùng giá trị mặc định. */
async function numberSetting(key: string, fallback: number): Promise<number> {
  const { data } = await getSupabaseServiceClient().from("system_settings").select("value").eq("key", key).maybeSingle();
  const value = Number(data?.value);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Quét các đơn chưa kết thúc và sinh cảnh báo vận hành, mỗi đơn tối đa một cảnh báo
 * còn mở cho mỗi loại. Cảnh báo trễ/kẹt tự đóng khi đơn đã kết thúc.
 */
export async function scanOperationalAlerts(now = new Date(), options: { deferOverdue?: boolean } = {}): Promise<AlertScanResult> {
  const db = getSupabaseServiceClient();
  const result: AlertScanResult = { scanned: 0, late: 0, stuck: 0, invalidFlow: 0, cashOverdue: 0, noShipper: 0, resolved: 0, renotified: 0, integrity: null, overdue: null };
  const stuckHours = await numberSetting("STUCK_STATUS_HOURS", 24);

  const { data: orderRows, error } = await db.from("orders")
    .select(`id, tracking_code, service_type, created_at, updated_at, expected_delivery_date,
      order_statuses!inner(code, name, is_final),
      pickup_warehouse:warehouses!orders_pickup_warehouse_id_fkey(province, region_code),
      delivery_warehouse:warehouses!orders_delivery_warehouse_id_fkey(province, region_code)`)
    .eq("order_statuses.is_final", false)
    .order("created_at", { ascending: true })
    .limit(MAX_ORDERS_PER_SCAN);
  if (error) throw new Error(error.message);
  const orders = (orderRows ?? []) as unknown as ScanOrder[];
  result.scanned = orders.length;

  const wanted: Array<{ order_id: string; alert_type: string; title: string; message: string; details: Record<string, unknown> }> = [];

  // 1) Đơn quá thời gian giao dự kiến.
  for (const order of orders) {
    const zone = routeZone(relationValue(order.pickup_warehouse), relationValue(order.delivery_warehouse));
    const eta = estimateDeliveryDate(order.created_at, order.service_type, order.expected_delivery_date, zone).date;
    if (eta && Date.parse(eta) < now.getTime()) {
      wanted.push({
        order_id: order.id,
        alert_type: ALERT_TYPE.LATE,
        title: `Đơn ${order.tracking_code} trễ hạn giao`,
        message: `Đơn ${order.tracking_code} đã quá thời gian giao dự kiến (${new Date(eta).toLocaleString("vi-VN")}) nhưng chưa hoàn tất.`,
        details: { expectedDeliveryDate: eta, zone, status: relationValue(order.order_statuses)?.code ?? null },
      });
    }
  }

  // 2) Đơn bị giữ ở một trạng thái quá lâu: không có cập nhật nào trong N giờ.
  const staleBefore = now.getTime() - stuckHours * 60 * 60 * 1000;
  /** Đơn quá lâu không đổi trạng thái. */
  const staleOrders = orders.filter((order) => Date.parse(order.updated_at) < staleBefore);
  const lastActivity = new Map<string, number>();
  for (const group of chunk(staleOrders.map((order) => order.id), 150)) {
    const [delivery, warehouse] = await Promise.all([
      db.from("delivery_events").select("order_id, event_time").in("order_id", group).gte("event_time", new Date(staleBefore).toISOString()),
      db.from("warehouse_events").select("order_id, event_time").in("order_id", group).gte("event_time", new Date(staleBefore).toISOString()),
    ]);
    if (delivery.error) throw new Error(delivery.error.message);
    if (warehouse.error) throw new Error(warehouse.error.message);
    for (const row of [...(delivery.data ?? []), ...(warehouse.data ?? [])]) {
      lastActivity.set(row.order_id, Math.max(lastActivity.get(row.order_id) ?? 0, Date.parse(row.event_time)));
    }
  }
  for (const order of staleOrders) {
    if (lastActivity.has(order.id)) continue;
    const status = relationValue(order.order_statuses);
    wanted.push({
      order_id: order.id,
      alert_type: ALERT_TYPE.STUCK,
      title: `Đơn ${order.tracking_code} bị giữ quá lâu`,
      message: `Đơn ${order.tracking_code} ở trạng thái "${status?.name ?? status?.code ?? "không rõ"}" hơn ${stuckHours} giờ mà chưa có cập nhật mới.`,
      details: { status: status?.code ?? null, since: order.updated_at, thresholdHours: stuckHours },
    });
  }

  // 3) Luồng trạng thái không hợp lệ: có sự kiện giao nhận sau khi đơn đã kết thúc.
  const since = new Date(now.getTime() - INVALID_FLOW_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: recentEvents, error: eventsError } = await db.from("delivery_events")
    .select("order_id, event_time, order_statuses!delivery_events_status_id_fkey(code, name), orders(tracking_code)")
    .gte("event_time", since).order("event_time", { ascending: true }).limit(10000);
  if (eventsError) throw new Error(eventsError.message);
  const finishedAt = new Map<string, { code: string; time: string }>();
  const flagged = new Set<string>();
  for (const event of (recentEvents ?? []) as unknown as Array<{ order_id: string; event_time: string; order_statuses: { code: string; name: string } | { code: string; name: string }[] | null; orders: { tracking_code: string } | { tracking_code: string }[] | null }>) {
    const code = relationValue(event.order_statuses)?.code ?? "";
    const finished = finishedAt.get(event.order_id);
    if (finished && !flagged.has(event.order_id)) {
      flagged.add(event.order_id);
      const tracking = relationValue(event.orders)?.tracking_code ?? event.order_id;
      wanted.push({
        order_id: event.order_id,
        alert_type: ALERT_TYPE.INVALID_FLOW,
        title: `Đơn ${tracking} có trạng thái bất thường`,
        message: `Đơn ${tracking} đã kết thúc ở trạng thái ${finished.code} nhưng vẫn phát sinh sự kiện ${code} sau đó.`,
        details: { finalStatus: finished.code, finalAt: finished.time, unexpectedStatus: code, unexpectedAt: event.event_time },
      });
    }
    if (!finished && FINAL_STATUS_CODES.includes(code)) finishedAt.set(event.order_id, { code, time: event.event_time });
  }

  // 4) Shipper giữ tiền COD đã thu quá hạn nộp về bưu cục (đơn đã giao nên không nằm trong danh sách đơn chưa kết thúc ở trên).
  const cashDeadlineHours = await numberSetting("CASH_HANDOVER_DEADLINE_HOURS", 24);
  const cashDueBefore = new Date(now.getTime() - cashDeadlineHours * 60 * 60 * 1000).toISOString();
  const { data: overdueRows, error: overdueError } = await db.from("cod_transactions")
    .select("order_id, amount, collected_at, orders(tracking_code), shipper:users!cod_transactions_collected_by_fkey(full_name)")
    .eq("status", "collected").is("handed_over_at", null).lt("collected_at", cashDueBefore)
    .order("collected_at", { ascending: true }).limit(500);
  if (overdueError) throw new Error(overdueError.message);
  for (const row of (overdueRows ?? []) as unknown as Array<{ order_id: string; amount: number; collected_at: string; orders: { tracking_code: string } | { tracking_code: string }[] | null; shipper: { full_name: string } | { full_name: string }[] | null }>) {
    const tracking = relationValue(row.orders)?.tracking_code ?? row.order_id;
    const shipperName = relationValue(row.shipper)?.full_name ?? "Shipper";
    const hours = Math.floor((now.getTime() - Date.parse(row.collected_at)) / (60 * 60 * 1000));
    wanted.push({
      order_id: row.order_id,
      alert_type: ALERT_TYPE.CASH_OVERDUE,
      title: `Đơn ${tracking}: chưa nộp tiền COD`,
      message: `${shipperName} đã thu COD ${Number(row.amount).toLocaleString("vi-VN")}đ của đơn ${tracking} từ ${new Date(row.collected_at).toLocaleString("vi-VN")} nhưng chưa nộp về bưu cục (quá hạn ${hours} giờ, hạn nộp ${cashDeadlineHours} giờ).`,
      details: { collectedAt: row.collected_at, amount: Number(row.amount), thresholdHours: cashDeadlineHours },
    });
  }

  // 5) Kho không có shipper phù hợp cho chặng đang chờ phân công: Admin cần gán nhân viên vào kho.
  const missing = await findLegsWithoutShipper(orders.map((order) => order.id));
  for (const leg of missing) {
    const tracking = orders.find((order) => order.id === leg.orderId)?.tracking_code ?? leg.orderId;
    const kind = leg.legType === "PICKUP" ? "lấy hàng" : "giao hàng";
    wanted.push({
      order_id: leg.orderId,
      alert_type: ALERT_TYPE.NO_SHIPPER,
      title: `Đơn ${tracking}: kho chưa có shipper ${kind}`,
      message: `Đơn ${tracking} đang chờ phân công chặng ${kind} nhưng kho ${leg.warehouseName} không có shipper ${kind} nào đang hoạt động. Admin cần gán nhân viên vào kho.`,
      details: { warehouseId: leg.warehouseId, legType: leg.legType },
    });
  }

  // Bỏ cảnh báo đã tồn tại (còn mở) rồi ghi các cảnh báo mới.
  const existing = new Set<string>();
  for (const group of chunk(Array.from(new Set(wanted.map((alert) => alert.order_id))), 150)) {
    const { data: open, error: openError } = await db.from("alerts").select("order_id, alert_type")
      .in("order_id", group).in("status", ["open", "acknowledged"]);
    if (openError) throw new Error(openError.message);
    for (const row of open ?? []) existing.add(`${row.order_id}:${row.alert_type}`);
  }
  for (const alert of wanted) {
    if (existing.has(`${alert.order_id}:${alert.alert_type}`)) continue;
    const { error: insertError } = await db.from("alerts").insert({ ...alert, details: alert.details as never });
    if (insertError) {
      if (insertError.code === "23505") continue;
      throw new Error(insertError.message);
    }
    if (alert.alert_type === ALERT_TYPE.LATE) result.late += 1;
    else if (alert.alert_type === ALERT_TYPE.STUCK) result.stuck += 1;
    else if (alert.alert_type === ALERT_TYPE.CASH_OVERDUE) result.cashOverdue += 1;
    else if (alert.alert_type === ALERT_TYPE.NO_SHIPPER) result.noShipper += 1;
    else result.invalidFlow += 1;
  }

  // Tự đóng cảnh báo trễ/kẹt khi đơn đã kết thúc.
  const { data: openAlerts, error: openAlertsError } = await db.from("alerts")
    .select("id, orders!inner(order_statuses!inner(is_final))")
    .in("alert_type", [ALERT_TYPE.LATE, ALERT_TYPE.STUCK]).eq("status", "open")
    .eq("orders.order_statuses.is_final", true).limit(500);
  if (openAlertsError) throw new Error(openAlertsError.message);
  /** Cảnh báo cần đóng. */
  const resolvedIds = (openAlerts ?? []).map((row) => row.id);
  if (resolvedIds.length > 0) {
    const { error: resolveError } = await db.from("alerts")
      .update({ status: "resolved", resolved_at: now.toISOString() }).in("id", resolvedIds);
    if (resolveError) throw new Error(resolveError.message);
    result.resolved = resolvedIds.length;
  }
  // Tự đóng cảnh báo thiếu shipper khi kho đã có shipper hoặc chặng đã được phân công.
  const stillMissing = new Set(missing.map((leg) => leg.orderId));
  const { data: openShipper, error: openShipperError } = await db.from("alerts")
    .select("id, order_id").eq("alert_type", ALERT_TYPE.NO_SHIPPER).in("status", ["open", "acknowledged"]).limit(500);
  if (openShipperError) throw new Error(openShipperError.message);
  /** Cảnh báo thiếu shipper đã được khắc phục. */
  const fixedIds = (openShipper ?? []).filter((row) => !stillMissing.has(row.order_id as string)).map((row) => row.id);
  if (fixedIds.length > 0) {
    const { error: fixError } = await db.from("alerts").update({ status: "resolved", resolved_at: now.toISOString() }).in("id", fixedIds);
    if (fixError) throw new Error(fixError.message);
    result.resolved += fixedIds.length;
  }

  // Tự đóng cảnh báo tiền COD quá hạn khi bưu cục đã xác nhận nhận tiền.
  const { data: openCash, error: openCashError } = await db.from("alerts")
    .select("id, order_id").eq("alert_type", ALERT_TYPE.CASH_OVERDUE).in("status", ["open", "acknowledged"]).not("order_id", "is", null).limit(500);
  if (openCashError) throw new Error(openCashError.message);
  if ((openCash ?? []).length > 0) {
    const { data: settled, error: settledError } = await db.from("cod_transactions")
      .select("order_id").in("order_id", (openCash ?? []).map((row) => row.order_id as string)).not("handed_over_at", "is", null);
    if (settledError) throw new Error(settledError.message);
    const settledOrders = new Set((settled ?? []).map((row) => row.order_id));
    /** Cảnh báo tiền mặt đã được xử lý. */
    const settledAlertIds = (openCash ?? []).filter((row) => settledOrders.has(row.order_id as string)).map((row) => row.id);
    if (settledAlertIds.length > 0) {
      const { error: settleError } = await db.from("alerts").update({ status: "resolved", resolved_at: now.toISOString() }).in("id", settledAlertIds);
      if (settleError) throw new Error(settleError.message);
      result.resolved += settledAlertIds.length;
    }
  }

  // Nhắc lại các cảnh báo vẫn chưa được giải quyết sau mỗi ALERT_RENOTIFY_HOURS giờ (mặc định 12).
  // Chạy sau bước tự đóng để không nhắc những cảnh báo của đơn đã kết thúc.
  const renotifyHours = await numberSetting("ALERT_RENOTIFY_HOURS", 12);
  const { data: renotified, error: renotifyError } = await db.rpc("renotify_unresolved_alerts", { p_hours: renotifyHours });
  if (renotifyError) throw new Error(renotifyError.message);
  result.renotified = Number(renotified ?? 0);

  // Đơn quá hạn giao: gửi email cho người gửi/nhận, hết thời gian ân hạn thì khóa. Lỗi ở đây không làm hỏng việc quét cảnh báo.
  // Khi người dùng đang chờ phản hồi (mở trang, bấm Quét ngay), việc gửi email chạy sau khi đã trả kết quả để trang không bị treo.
  const runOverdue = async (): Promise<void> => {
    try {
      result.overdue = await processOverdueOrders(now);
    } catch (overdueError) {
      console.error("Xử lý đơn quá hạn thất bại", overdueError instanceof Error ? overdueError.message : overdueError);
    }
  };
  if (options.deferOverdue) after(runOverdue);
  else await runOverdue();

  // Kiểm tra toàn vẹn dữ liệu định kỳ (chỉ đọc database): bắt việc sửa dữ liệu trực tiếp rồi sửa lại giữa các lần Admin quét thủ công.
  // Lỗi ở bước này (ví dụ chưa chạy migration) không làm hỏng việc quét cảnh báo.
  try {
    result.integrity = await runIntegrityPass(40);
  } catch (integrityError) {
    console.error("Quét toàn vẹn định kỳ thất bại", integrityError instanceof Error ? integrityError.message : integrityError);
  }

  await db.from("system_settings").upsert(
    { key: LAST_SCAN_KEY, value: now.toISOString(), description: "Lần quét cảnh báo tự động gần nhất" },
    { onConflict: "key" },
  );
  return result;
}

/** Các chặng lấy hàng/giao cuối đang chờ phân công mà kho phụ trách không có shipper phù hợp nào đang hoạt động. */
async function findLegsWithoutShipper(orderIds: string[]): Promise<Array<{ orderId: string; legType: string; warehouseId: string; warehouseName: string }>> {
  if (orderIds.length === 0) return [];
  const db = getSupabaseServiceClient();
  const { data: role, error: roleError } = await db.from("roles").select("id").eq("code", RoleCode.DELIVERY_STAFF).maybeSingle();
  if (roleError) throw new Error(roleError.message);
  if (!role) return [];
  const { data: shippers, error: shipperError } = await db.from("users")
    .select("warehouse_id, shipper_type").eq("role_id", role.id).eq("status", "active").not("warehouse_id", "is", null).limit(5000);
  if (shipperError) throw new Error(shipperError.message);
  const byWarehouse = new Map<string, ShipperType[]>();
  for (const shipper of shippers ?? []) {
    const list = byWarehouse.get(shipper.warehouse_id as string) ?? [];
    list.push((shipper.shipper_type ?? "BOTH") as ShipperType);
    byWarehouse.set(shipper.warehouse_id as string, list);
  }
  const result: Array<{ orderId: string; legType: string; warehouseId: string; warehouseName: string }> = [];
  for (const group of chunk(orderIds, 150)) {
    const { data: legs, error } = await db.from("shipment_legs")
      .select("order_id, leg_type, from_warehouse_id, to_warehouse_id, from:warehouses!shipment_legs_from_warehouse_id_fkey(name), to:warehouses!shipment_legs_to_warehouse_id_fkey(name)")
      .in("order_id", group).eq("status", "PENDING").in("leg_type", ["PICKUP", "LAST_MILE"]);
    if (error) throw new Error(error.message);
    for (const leg of legs ?? []) {
      const pickup = leg.leg_type === "PICKUP";
      const warehouseId = pickup ? leg.to_warehouse_id : leg.from_warehouse_id;
      if (!warehouseId || (byWarehouse.get(warehouseId) ?? []).some((type) => shipperTypeAllows(type, leg.leg_type))) continue;
      const warehouse = relationValue((pickup ? leg.to : leg.from) as { name: string } | { name: string }[] | null);
      result.push({ orderId: leg.order_id, legType: leg.leg_type, warehouseId, warehouseName: warehouse?.name ?? "phụ trách" });
    }
  }
  return result;
}

/** Thời điểm quét cảnh báo gần nhất (ISO) hoặc null nếu chưa từng quét. */
export async function getLastAlertScanAt(): Promise<string | null> {
  const { data } = await getSupabaseServiceClient().from("system_settings").select("value").eq("key", LAST_SCAN_KEY).maybeSingle();
  return data?.value && Number.isFinite(Date.parse(data.value)) ? data.value : null;
}

/** Quét lười biếng khi người dùng vận hành mở trang; tránh quét lại trong khoảng ngắn. */
export async function scanAlertsIfDue(): Promise<AlertScanResult | null> {
  const db = getSupabaseServiceClient();
  const intervalMinutes = await numberSetting("ALERT_SCAN_INTERVAL_MINUTES", 10);
  const { data: last } = await db.from("system_settings").select("value").eq("key", LAST_SCAN_KEY).maybeSingle();
  const lastTime = Date.parse(last?.value ?? "");
  if (Number.isFinite(lastTime) && Date.now() - lastTime < intervalMinutes * 60 * 1000) return null;
  // Giữ chỗ trước khi quét để các request đồng thời không quét trùng.
  const { error } = await db.from("system_settings").upsert(
    { key: LAST_SCAN_KEY, value: new Date().toISOString(), description: "Lần quét cảnh báo tự động gần nhất" },
    { onConflict: "key" },
  );
  if (error) return null;
  return scanOperationalAlerts(new Date(), { deferOverdue: true });
}
