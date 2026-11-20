import { RoleCode, WarehouseLevelCode, WarehouseStatusCode, type AuthTokenPayload } from "@delivery/shared";
import type { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getUserOperationalScope } from "@/lib/dispatcher-scope";

type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

/**
 * Phạm vi kho để lọc ticket. `warehouseIds: null` nghĩa là không giới hạn (admin).
 * Điều phối viên cấp tỉnh thấy các kho đang hoạt động trong tỉnh; cấp khác chỉ thấy kho của mình.
 */
export async function ticketWarehouseScope(
  supabase: ServiceClient,
  auth: AuthTokenPayload,
): Promise<{ warehouseIds: string[] | null; error: string | null; status: number }> {
  if (auth.roleCode === RoleCode.ADMIN) return { warehouseIds: null, error: null, status: 200 };
  if (auth.roleCode !== RoleCode.DISPATCHER) return { warehouseIds: [], error: "Forbidden", status: 403 };

  const scope = await getUserOperationalScope(auth);
  if (scope.error) return { warehouseIds: [], error: "Không thể kiểm tra phạm vi phụ trách.", status: 500 };
  if (!scope.warehouseId) return { warehouseIds: [], error: "Tài khoản chưa được gán kho phụ trách", status: 409 };

  if (scope.warehouseLevel !== WarehouseLevelCode.PROVINCE) return { warehouseIds: [scope.warehouseId], error: null, status: 200 };
  const ids: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("warehouses").select("id")
      .eq("province", scope.province ?? "")
      .eq("status", WarehouseStatusCode.ACTIVE)
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) return { warehouseIds: [], error: "Không thể kiểm tra phạm vi phụ trách.", status: 500 };
    ids.push(...(data ?? []).map((warehouse) => warehouse.id));
    if (!data || data.length < 1000) break;
  }
  return { warehouseIds: ids, error: null, status: 200 };
}
