// Tìm tài khoản người nhận theo số điện thoại.

import { RoleCode } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/**
 * Tìm tài khoản khách hàng đang hoạt động có số điện thoại trùng với người nhận,
 * để đơn hiển thị trong mục "Đơn nhận" của họ. Số điện thoại là duy nhất trên bảng users;
 * chỉ khớp tài khoản vai trò khách hàng để không gán đơn cho nhân viên nội bộ.
 */
export async function findReceiverUserId(phone: string | null | undefined): Promise<string | null> {
  const normalized = phone?.trim();
  if (!normalized) return null;
  const { data, error } = await getSupabaseServiceClient()
    .from("users")
    .select("id, roles(code)")
    .eq("phone", normalized)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const role = Array.isArray(data.roles) ? data.roles[0] : data.roles;
  return role?.code === RoleCode.CUSTOMER ? data.id : null;
}
