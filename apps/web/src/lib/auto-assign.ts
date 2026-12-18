// Phân công shipper tự động: chia đều các chặng chờ cho shipper còn slot trong đúng kho vận hành.

import { RoleCode, ShipmentLegStatusCode, ShipmentLegType } from "@delivery/shared";
import { blockedReason, pickShipper, type BlockedReason, type ShipperCandidate } from "@/lib/auto-assign-rules";
import { looseDb } from "@/lib/correction-service";
import { writeLegAssignment, type LegToAssign } from "@/lib/leg-assignment";
import { isOrderLocked } from "@/lib/order-lock";
import { isOrderAwaitingPayment } from "@/lib/prepayment";
import { loadShipperCapacities, vietnamDayStartIso } from "@/lib/shipper-capacity";
import { checkLegAssignable } from "@/lib/shipment-leg-rules";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Số chặng chờ xử lý tối đa mỗi lượt. */
const MAX_LEGS_PER_RUN = 300;

/** Nhóm chặng chờ không phân công được. */
export interface BlockedGroup {
  warehouseId: string;
  warehouseName: string;
  legType: "PICKUP" | "LAST_MILE";
  waiting: number;
  reason: BlockedReason;
}

/** Kết quả một lượt phân công tự động. */
export interface AutoAssignResult {
  assigned: number;
  blocked: BlockedGroup[];
  /** Tổng số chặng đã sẵn sàng phân công trong phạm vi. */
  ready: number;
}

/** Kho trong phạm vi xử lý. */
export interface ScopedWarehouse { id: string; province: string | null; warehouse_level: string }

/** Tùy chọn một lượt chạy. */
export interface AutoAssignOptions {
  /** Người bấm nút hoặc gây ra việc cần phân công; thiếu thì dùng một Admin đang hoạt động. */
  actorId?: string | null;
  /** Chỉ tính toán, không ghi gì (dùng cho banner cảnh báo). */
  dryRun?: boolean;
  /** Chỉ xử lý kho thỏa điều kiện (phạm vi của điều phối viên). */
  inScope?: (warehouse: ScopedWarehouse) => boolean;
}

/** Dữ liệu chặng đọc từ database. */
interface LegRow extends LegToAssign {
  sequence_no: number;
  from_warehouse_id: string | null;
  to_warehouse_id: string | null;
  status: string;
}

/** Người đứng tên phân công khi hệ thống tự chạy (cột người phân công bắt buộc có giá trị). */
async function systemActorId(): Promise<string | null> {
  const { data } = await looseDb().from("users").select("id, roles!inner(code)").eq("status", "active").eq("roles.code", RoleCode.ADMIN).limit(1);
  return (data?.[0] as { id: string } | undefined)?.id ?? null;
}

/** Người đứng tên phân công chỉ nhận Admin hoặc điều phối viên; vai trò khác (nhân viên kho, shipper gây ra việc) thì bỏ qua. */
async function dispatcherActor(userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const { data } = await looseDb().from("users").select("id, roles!inner(code)").eq("id", userId).eq("status", "active").in("roles.code", [RoleCode.ADMIN, RoleCode.DISPATCHER]).maybeSingle();
  return (data as { id: string } | null)?.id ?? null;
}

/** Phân công đều các chặng chờ cho shipper còn slot; chặng nào không có ai nhận được thì gom vào `blocked`. */
export async function autoAssignLegs(options: AutoAssignOptions = {}): Promise<AutoAssignResult> {
  const supabase = getSupabaseServiceClient();
  const result: AutoAssignResult = { assigned: 0, blocked: [], ready: 0 };

  const { data: legRows, error } = await supabase
    .from("shipment_legs")
    .select("id, order_id, sequence_no, leg_type, from_warehouse_id, to_warehouse_id, status, attempt_no, is_return, assigned_staff_id")
    .eq("status", ShipmentLegStatusCode.PENDING)
    .is("assigned_staff_id", null)
    .in("leg_type", [ShipmentLegType.PICKUP, ShipmentLegType.LAST_MILE])
    .order("created_at", { ascending: true })
    .limit(MAX_LEGS_PER_RUN);
  if (error) throw new Error(error.message);
  const legs = (legRows ?? []) as unknown as LegRow[];
  if (legs.length === 0) return result;

  /** Kho vận hành: kho đến của chặng lấy hàng, kho đi của chặng giao cuối. */
  const operationalOf = (leg: LegRow): string | null => (leg.leg_type === ShipmentLegType.PICKUP ? leg.to_warehouse_id : leg.from_warehouse_id);
  const warehouseIds = [...new Set(legs.map(operationalOf).filter((id): id is string => Boolean(id)))];
  if (warehouseIds.length === 0) return result;
  const { data: warehouseRows, error: warehouseError } = await supabase.from("warehouses").select("id, name, province, warehouse_level").in("id", warehouseIds);
  if (warehouseError) throw new Error(warehouseError.message);
  const warehouses = new Map((warehouseRows ?? []).map((row) => [row.id, row as ScopedWarehouse & { name: string }]));

  // Chỉ giữ chặng thật sự sẵn sàng: kho trong phạm vi, đơn không khóa/chưa chờ thanh toán, chặng trước đã xong.
  const orderOk = new Map<string, boolean>();
  const ready: Array<{ leg: LegRow; warehouseId: string }> = [];
  for (const leg of legs) {
    const warehouseId = operationalOf(leg);
    const warehouse = warehouseId ? warehouses.get(warehouseId) : undefined;
    if (!warehouseId || !warehouse) continue;
    if (options.inScope && !options.inScope(warehouse)) continue;
    if (!leg.is_return) {
      if (!orderOk.has(leg.order_id)) {
        orderOk.set(leg.order_id, !(await isOrderLocked(leg.order_id)) && !(await isOrderAwaitingPayment(leg.order_id)));
      }
      if (!orderOk.get(leg.order_id)) continue;
    }
    const assignable = await checkLegAssignable(supabase, { ...leg, responsibility_province: null } as never);
    if (assignable.error) continue;
    ready.push({ leg, warehouseId });
  }
  result.ready = ready.length;
  if (ready.length === 0) return result;

  // Shipper đang hoạt động theo từng kho, kèm sức chứa hôm nay.
  const readyWarehouseIds = [...new Set(ready.map((item) => item.warehouseId))];
  const { data: staffRows, error: staffError } = await looseDb()
    .from("users").select("id, full_name, warehouse_id, roles!inner(code)")
    .eq("status", "active").eq("roles.code", RoleCode.DELIVERY_STAFF).in("warehouse_id", readyWarehouseIds);
  if (staffError) throw new Error(staffError.message);
  const staff = (staffRows ?? []) as Array<{ id: string; full_name: string; warehouse_id: string }>;
  const capacities = await loadShipperCapacities(staff.map((row) => row.id));
  const pools = new Map<string, ShipperCandidate[]>();
  for (const row of staff) {
    const capacity = capacities.get(row.id);
    if (!capacity) continue;
    const list = pools.get(row.warehouse_id) ?? [];
    list.push({ id: row.id, name: row.full_name, shipperType: capacity.shipperType, dailyLimit: capacity.dailyLimit, assignedToday: capacity.assignedToday });
    pools.set(row.warehouse_id, list);
  }

  const actorId = options.dryRun ? null : (await dispatcherActor(options.actorId) ?? await systemActorId());
  if (!options.dryRun && !actorId) throw new Error("Không có tài khoản Admin để đứng tên phân công tự động");

  const blocked = new Map<string, BlockedGroup>();
  for (const { leg, warehouseId } of ready) {
    const pool = pools.get(warehouseId) ?? [];
    let done = false;
    // Thử lần lượt; nếu trigger database báo người đó vừa đủ đơn (hai nơi cùng phân công) thì loại và chọn người khác.
    for (;;) {
      const picked = pickShipper(pool, leg.leg_type);
      if (!picked) break;
      if (options.dryRun) {
        picked.assignedToday += 1;
        done = true;
        break;
      }
      const written = await writeLegAssignment({ leg, staffId: picked.id, assignedBy: actorId!, reason: "Phân công tự động" });
      if (written.ok) {
        picked.assignedToday += 1;
        result.assigned += 1;
        done = true;
        break;
      }
      if (written.capacityReached) { picked.assignedToday = picked.dailyLimit; continue; }
      console.error("Phân công tự động thất bại", { legId: leg.id, error: written.error });
      done = true; // Lỗi khác (không phải hết slot): bỏ qua chặng này, không báo là hết slot.
      break;
    }
    if (done) continue;
    const key = `${warehouseId}:${leg.leg_type}`;
    const group = blocked.get(key) ?? {
      warehouseId,
      warehouseName: warehouses.get(warehouseId)?.name ?? "Kho",
      legType: leg.leg_type as BlockedGroup["legType"],
      waiting: 0,
      reason: blockedReason(pool, leg.leg_type),
    };
    group.waiting += 1;
    blocked.set(key, group);
  }
  result.blocked = [...blocked.values()];
  if (!options.dryRun && result.blocked.length > 0) await notifyBlocked(result.blocked);
  return result;
}

/** Thông báo cho Admin và điều phối viên của kho khi hết slot; mỗi kho, mỗi loại chặng một lần mỗi ngày. */
async function notifyBlocked(groups: BlockedGroup[]): Promise<void> {
  const db = looseDb();
  const dayStart = vietnamDayStartIso();
  const { data: reviewers } = await db.from("users").select("id, warehouse_id, roles!inner(code)").eq("status", "active").in("roles.code", [RoleCode.ADMIN, RoleCode.DISPATCHER]);
  const people = (reviewers ?? []) as Array<{ id: string; warehouse_id: string | null; roles: { code: string } | Array<{ code: string }> }>;
  for (const group of groups) {
    const kind = group.legType === ShipmentLegType.PICKUP ? "lấy hàng" : "giao hàng";
    const title = `Hết slot shipper ${kind} tại ${group.warehouseName}`;
    const message = group.reason === "NO_SHIPPER"
      ? `${group.waiting} chặng ${kind} đang chờ nhưng kho chưa có shipper phù hợp. Cần bổ sung shipper hoặc phân công thủ công.`
      : `${group.waiting} chặng ${kind} đang chờ nhưng toàn bộ shipper của kho đã đủ đơn hôm nay. Duyệt thêm đơn cho shipper hoặc chờ sang ngày mới.`;
    const recipients = people.filter((person) => {
      const role = Array.isArray(person.roles) ? person.roles[0]?.code : person.roles?.code;
      return role === RoleCode.ADMIN || person.warehouse_id === group.warehouseId;
    });
    for (const person of recipients) {
      const { data: existing } = await db.from("notifications").select("id").eq("user_id", person.id).eq("title", title).gte("created_at", dayStart).limit(1);
      if (existing && existing.length > 0) continue;
      const { error } = await db.from("notifications").insert({ user_id: person.id, order_id: null, type: "system", title, message });
      if (error) console.error("Không tạo được thông báo hết slot", error.message);
    }
  }
}

/** Chạy phân công tự động sau một thao tác khác, không để lỗi làm hỏng thao tác chính. */
export async function autoAssignQuietly(actorId?: string | null): Promise<void> {
  try {
    await autoAssignLegs({ actorId: actorId ?? null });
  } catch (error) {
    console.error("Phân công tự động lỗi", error instanceof Error ? error.message : "unknown");
  }
}

