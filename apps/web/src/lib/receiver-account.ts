// Tìm tài khoản người nhận theo số điện thoại.

import { RoleCode } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/**
 * Tìm tài khoản khách hàng đang hoạt động có số điện thoại trùng với người nhận,
 * để đơn hiển thị trong mục "Đơn nhận" của họ. Nếu một số điện thoại có nhiều tài khoản thì ưu tiên người đặt đơn;
 * chỉ khớp tài khoản vai trò khách hàng để không gán đơn cho nhân viên nội bộ.
 */
export async function findReceiverUserId(phone: string | null | undefined, preferUserId?: string | null): Promise<string | null> {
  const normalized = phone?.trim();
  if (!normalized) return null;
  const { data, error } = await getSupabaseServiceClient()
    .from("users")
    .select("id, roles(code)")
    .eq("phone", normalized)
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error || !data) return null;
  /** Chỉ lấy tài khoản khách hàng. */
  const customers = data.filter((row) => {
    const role = Array.isArray(row.roles) ? row.roles[0] : row.roles;
    return role?.code === RoleCode.CUSTOMER;
  });
  // Nhiều tài khoản trùng số: ưu tiên chính người đang đặt đơn, nếu không thì lấy tài khoản tạo sớm nhất.
  return customers.find((row) => row.id === preferUserId)?.id ?? customers[0]?.id ?? null;
}
