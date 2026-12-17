// Dịch vụ yêu cầu thêm lượng đơn của shipper: phạm vi duyệt theo kho/tỉnh và gửi thông báo.

import { RoleCode, type AuthTokenPayload } from "@delivery/shared";
import { looseDb } from "@/lib/correction-service";
import { getUserOperationalScope, type OperationalWarehouseScope } from "@/lib/dispatcher-scope";
import { relationValue } from "@/lib/order-ui";
import { normalizeArea } from "@/lib/shipment-routing";

/** Nơi làm việc của shipper, dùng để xác định điều phối viên nào được duyệt. */
export interface ShipperPlace {
  id: string;
  full_name: string;
  warehouse_id: string | null;
  province: string | null;
  warehouse_province: string | null;
}

/** Cột chọn để lấy nơi làm việc. */
export const SHIPPER_PLACE_SELECT = "id, full_name, province, warehouse_id, warehouses(province)";

/** Chuyển dòng users kèm kho thành ShipperPlace. */
export function toShipperPlace(row: { id: string; full_name: string; province: string | null; warehouse_id: string | null; warehouses?: unknown }): ShipperPlace {
  const warehouse = relationValue(row.warehouses as { province: string | null } | Array<{ province: string | null }> | null);
  return { id: row.id, full_name: row.full_name, warehouse_id: row.warehouse_id, province: row.province, warehouse_province: warehouse?.province ?? null };
}

/**
 * Điều phối viên chỉ duyệt shipper thuộc phạm vi mình: cùng kho, hoặc cùng tỉnh nếu được gán kho trung tâm cấp tỉnh.
 * Cùng quy tắc với danh sách nhân viên giao hàng.
 */
export function scopeAllowsShipper(scope: Pick<OperationalWarehouseScope, "warehouseId" | "warehouseLevel" | "province">, shipper: ShipperPlace): boolean {
  if (!scope.warehouseId) return false;
  if (scope.warehouseLevel !== "PROVINCE") return shipper.warehouse_id === scope.warehouseId;
  return normalizeArea(shipper.warehouse_province ?? shipper.province) === normalizeArea(scope.province);
}

/** Đọc nơi làm việc của một shipper. */
export async function loadShipperPlace(shipperId: string): Promise<ShipperPlace | null> {
  const { data } = await looseDb().from("users").select(SHIPPER_PLACE_SELECT).eq("id", shipperId).maybeSingle();
  return data ? toShipperPlace(data as Parameters<typeof toShipperPlace>[0]) : null;
}

/** Người dùng này có quyền duyệt yêu cầu của shipper không: Admin mọi shipper, điều phối viên trong phạm vi. */
export async function canReviewShipper(auth: AuthTokenPayload, shipper: ShipperPlace): Promise<boolean> {
  if (auth.roleCode === RoleCode.ADMIN) return true;
  if (auth.roleCode !== RoleCode.DISPATCHER) return false;
  const scope = await getUserOperationalScope(auth);
  return !scope.error && scopeAllowsShipper(scope, shipper);
}

/** Gửi thông báo hệ thống cho một số người dùng. Lỗi gửi chỉ ghi log, không làm hỏng nghiệp vụ. */
export async function notifyUsers(userIds: string[], title: string, message: string): Promise<void> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return;
  const { error } = await looseDb().from("notifications").insert(ids.map((userId) => ({ user_id: userId, order_id: null, type: "system", title, message })));
  if (error) console.error("Creating capacity notification failed", error.message);
}

/** Báo cho Admin và các điều phối viên có quyền duyệt shipper này. */
export async function notifyReviewers(shipper: ShipperPlace, title: string, message: string): Promise<void> {
  const { data } = await looseDb().from("users")
    .select("id, province, warehouse_id, warehouses(province, warehouse_level, status), roles!inner(code)")
    .eq("status", "active")
    .in("roles.code", [RoleCode.ADMIN, RoleCode.DISPATCHER]);
  const ids: string[] = [];
  for (const user of (data ?? []) as Array<{ id: string; province: string | null; warehouse_id: string | null; warehouses: unknown; roles: unknown }>) {
    const role = relationValue(user.roles as { code: string } | Array<{ code: string }> | null)?.code;
    if (role === RoleCode.ADMIN) { ids.push(user.id); continue; }
    const warehouse = relationValue(user.warehouses as { province: string | null; warehouse_level: string | null; status: string | null } | Array<{ province: string | null; warehouse_level: string | null; status: string | null }> | null);
    if (!user.warehouse_id || (warehouse?.status && warehouse.status !== "active")) continue;
    if (scopeAllowsShipper({ warehouseId: user.warehouse_id, warehouseLevel: warehouse?.warehouse_level ?? null, province: warehouse?.province ?? user.province }, shipper)) ids.push(user.id);
  }
  await notifyUsers(ids, title, message);
}
