// Quy tắc khi quản trị viên tạo và sửa tài khoản.

import { RoleCode, WarehouseLevelCode, WarehouseStatusCode } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Vai trò vận hành phải gắn với một kho; các vai trò khác thì không. */
export const OPERATIONAL_ROLE_CODES: readonly string[] = [RoleCode.DISPATCHER, RoleCode.DELIVERY_STAFF, RoleCode.WAREHOUSE_STAFF];

/** Số điện thoại đã thuộc về tài khoản khác chưa (bỏ qua chính tài khoản đang sửa). */
export async function isPhoneInUse(phone: string, excludeUserId?: string): Promise<{ inUse: boolean; error: string | null }> {
  let query = getSupabaseServiceClient().from("users").select("id").eq("phone", phone).limit(1);
  if (excludeUserId) query = query.neq("id", excludeUserId);
  const { data, error } = await query;
  if (error) return { inUse: false, error: error.message };
  return { inUse: (data ?? []).length > 0, error: null };
}

/** Thông báo khi số điện thoại đã được dùng. */
export const PHONE_IN_USE_MESSAGE = "Số điện thoại này đã được dùng cho tài khoản khác";

/** Kết quả kiểm tra việc gán kho cho tài khoản. */
export interface WarehouseAssignment {
  province: string | null;
  error: string | null;
  status: number;
}

/** Kiểm tra kho được gán hợp lệ với vai trò và trả về tỉnh phụ trách đồng bộ theo kho. */
export async function resolveWarehouseAssignment(roleCode: string, warehouseId: string | null): Promise<WarehouseAssignment> {
  if (!warehouseId) return { province: null, error: null, status: 200 };
  const { data: warehouse, error } = await getSupabaseServiceClient()
    .from("warehouses")
    .select("id, province, status, warehouse_level")
    .eq("id", warehouseId)
    .maybeSingle();
  if (error) return { province: null, error: error.message, status: 500 };
  if (!warehouse || warehouse.status !== WarehouseStatusCode.ACTIVE) {
    return { province: null, error: "Kho không tồn tại hoặc đang tạm dừng", status: 400 };
  }
  if (roleCode === RoleCode.DISPATCHER
    && warehouse.warehouse_level !== WarehouseLevelCode.PROVINCE) {
    return { province: null, error: "Điều phối viên phải được gán vào kho trung tâm cấp tỉnh", status: 400 };
  }
  if (roleCode === RoleCode.DELIVERY_STAFF && warehouse.warehouse_level !== WarehouseLevelCode.COMMUNE) {
    return { province: null, error: "Nhân viên giao nhận phải được gán vào kho con cấp xã/phường", status: 400 };
  }
  return { province: warehouse.province, error: null, status: 200 };
}
