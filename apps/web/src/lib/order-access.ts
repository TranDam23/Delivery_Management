// Quyết định mỗi vai trò được xem những đơn hàng nào.

import { RoleCode, WarehouseLevelCode, WarehouseStatusCode, type AuthTokenPayload } from "@delivery/shared";
import type { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getUserOperationalScope } from "@/lib/dispatcher-scope";

/** Client Supabase dùng khóa service. */
type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

/** Số dòng đọc mỗi lần khi phân trang. */
const ACCESS_BATCH_SIZE = 1000;

/** Thông tin đơn cần để kiểm tra quyền. */
type OrderAccessRow = {
  id: string;
  sender_user_id: string | null;
  receiver_user_id: string | null;
  pickup_warehouse_id: string | null;
  delivery_warehouse_id: string | null;
};

/** Kết quả đọc dữ liệu kèm lỗi. */
type AccessResult<T> = {
  rows: T[];
  error: string | null;
};

/** Kết quả kiểm tra quyền xem một đơn. */
export type OrderViewAccess =
  | { allowed: true; canConfirmReceipt: boolean; isCustomerParticipant: boolean }
  | { allowed: false; error: string; status: number };

/** Đọc hết dữ liệu theo từng trang, tránh bị giới hạn số dòng. */
async function fetchAllRows<T>(
  load: (from: number, to: number) => Promise<{ data: T[] | null; error: { message: string } | null }>,
): Promise<AccessResult<T>> {
  const rows: T[] = [];
  for (let from = 0; ; from += ACCESS_BATCH_SIZE) {
    const result = await load(from, from + ACCESS_BATCH_SIZE - 1);
    if (result.error) return { rows: [], error: result.error.message };
    const batch = result.data ?? [];
    rows.push(...batch);
    if (batch.length < ACCESS_BATCH_SIZE) return { rows, error: null };
  }
}

/** Lấy các đơn có đi qua danh sách kho. */
async function orderIdsForWarehouses(
  supabase: ServiceClient,
  warehouseIds: string[],
): Promise<{ ids: string[]; error: string | null }> {
  const ids = new Set<string>();
  for (let offset = 0; offset < warehouseIds.length; offset += 100) {
    const batch = warehouseIds.slice(offset, offset + 100);
    const filter = `pickup_warehouse_id.in.(${batch.join(",")}),delivery_warehouse_id.in.(${batch.join(",")})`;
    const [orders, legs] = await Promise.all([
      fetchAllRows<{ id: string }>(async (from, to) => await supabase
        .from("orders")
        .select("id")
        .or(filter)
        .order("id", { ascending: true })
        .range(from, to)),
      fetchAllRows<{ order_id: string }>(async (from, to) => await supabase
        .from("shipment_legs")
        .select("order_id")
        .or(`from_warehouse_id.in.(${batch.join(",")}),to_warehouse_id.in.(${batch.join(",")})`)
        .order("order_id", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)),
    ]);
    if (orders.error) return { ids: [], error: orders.error };
    if (legs.error) return { ids: [], error: legs.error };
    orders.rows.forEach((order) => ids.add(order.id));
    legs.rows.forEach((leg) => ids.add(leg.order_id));
  }
  return { ids: Array.from(ids), error: null };
}

/**
 * Returns the order IDs visible to a role. `ids: null` means unrestricted
 * access and is reserved for ADMIN.
 */
export async function getVisibleOrderIds(
  supabase: ServiceClient,
  auth: AuthTokenPayload,
  direction?: "sent" | "received",
): Promise<{ ids: string[] | null; error: string | null; status?: number }> {
  if (auth.roleCode === RoleCode.ADMIN) return { ids: null, error: null };

  if (
    auth.roleCode === RoleCode.DISPATCHER
    || auth.roleCode === RoleCode.WAREHOUSE_STAFF
  ) {
    const scope = await getUserOperationalScope(auth);
    if (scope.error) return { ids: [], error: scope.error, status: 500 };
    if (!scope.warehouseId) {
      return { ids: [], error: "Tài khoản chưa được gán kho phụ trách", status: 409 };
    }

    let warehouseIds = [scope.warehouseId];
    if (auth.roleCode === RoleCode.DISPATCHER && scope.warehouseLevel === WarehouseLevelCode.PROVINCE) {
      const provinceWarehouses = await fetchAllRows<{ id: string }>(async (from, to) => await supabase
        .from("warehouses")
        .select("id")
        .eq("province", scope.province ?? "")
        .eq("status", WarehouseStatusCode.ACTIVE)
        .order("id", { ascending: true })
        .range(from, to));
      if (provinceWarehouses.error) return { ids: [], error: provinceWarehouses.error };
      warehouseIds = provinceWarehouses.rows.map((warehouse) => warehouse.id);
    }

    const visibleOrders = await orderIdsForWarehouses(supabase, warehouseIds);
    return { ids: visibleOrders.ids, error: visibleOrders.error };
  }

  if (auth.roleCode === RoleCode.DELIVERY_STAFF) {
    const [deliveries, legs] = await Promise.all([
      fetchAllRows<{ order_id: string }>(async (from, to) => await supabase
        .from("deliveries")
        .select("order_id, shipment_leg_id")
        .eq("delivery_staff_id", auth.userId)
        .is("shipment_leg_id", null)
        .order("order_id", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)),
      fetchAllRows<{ order_id: string }>(async (from, to) => await supabase
        .from("shipment_legs")
        .select("order_id")
        .eq("assigned_staff_id", auth.userId)
        .order("order_id", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)),
    ]);
    if (deliveries.error) return { ids: [], error: deliveries.error };
    if (legs.error) return { ids: [], error: legs.error };
    return {
      ids: Array.from(new Set([
        ...deliveries.rows.map((delivery) => delivery.order_id),
        ...legs.rows.map((leg) => leg.order_id),
      ])),
      error: null,
    };
  }

  if (auth.roleCode === RoleCode.CUSTOMER) {
    const [sentOrders, receivedOrders] = await Promise.all([
      direction === "received"
        ? Promise.resolve({ rows: [], error: null })
        : fetchAllRows<{ id: string }>(async (from, to) => await supabase
          .from("orders")
          .select("id")
          .eq("sender_user_id", auth.userId)
          .order("id", { ascending: true })
          .range(from, to)),
      direction === "sent"
        ? Promise.resolve({ rows: [], error: null })
        : fetchAllRows<{ id: string }>(async (from, to) => await supabase
          .from("orders")
          .select("id")
          .eq("receiver_user_id", auth.userId)
          .order("id", { ascending: true })
          .range(from, to)),
    ]);
    if (sentOrders.error) return { ids: [], error: sentOrders.error };
    if (receivedOrders.error) return { ids: [], error: receivedOrders.error };

    return {
      ids: Array.from(new Set([
        ...sentOrders.rows.map((order) => order.id),
        ...receivedOrders.rows.map((order) => order.id),
      ])),
      error: null,
    };
  }

  return { ids: [], error: "Forbidden", status: 403 };
}

/**
 * Checks the same role-specific order scope used by the order list before a
 * detail or related endpoint returns order data.
 */
export async function checkOrderViewAccess(
  supabase: ServiceClient,
  auth: AuthTokenPayload,
  orderId: string,
): Promise<OrderViewAccess> {
  /** Truy vấn thông tin đơn cần kiểm tra. */
  const orderQuery = () => supabase.from("orders")
    .select("id, sender_user_id, receiver_user_id, pickup_warehouse_id, delivery_warehouse_id")
    .eq("id", orderId)
    .maybeSingle();
  /** Trả về kết quả từ chối. */
  const denied = (): OrderViewAccess => ({ allowed: false, error: "Forbidden", status: 403 });
  /** Trả về kết quả cho phép. */
  const allowed = (canConfirmReceipt = false, isCustomerParticipant = false): OrderViewAccess => ({
    allowed: true,
    canConfirmReceipt,
    isCustomerParticipant,
  });

  if (auth.roleCode === RoleCode.ADMIN) {
    const { data, error } = await supabase.from("orders").select("id").eq("id", orderId).maybeSingle();
    if (error) return { allowed: false, error: error.message, status: 500 };
    return data ? allowed(true) : { allowed: false, error: "Order not found", status: 404 };
  }

  if (auth.roleCode === RoleCode.CUSTOMER) {
    const { data, error } = await orderQuery();
    if (error) return { allowed: false, error: error.message, status: 500 };
    const order = data as OrderAccessRow | null;
    if (!order || (order.sender_user_id !== auth.userId && order.receiver_user_id !== auth.userId)) return denied();
    return allowed(order.receiver_user_id === auth.userId, true);
  }

  if (auth.roleCode === RoleCode.DISPATCHER || auth.roleCode === RoleCode.WAREHOUSE_STAFF) {
    const [scope, orderResult] = await Promise.all([
      getUserOperationalScope(auth),
      orderQuery(),
    ]);
    if (scope.error) return { allowed: false, error: scope.error, status: 500 };
    if (!scope.warehouseId) {
      return { allowed: false, error: "Tài khoản chưa được gán kho phụ trách", status: 409 };
    }
    if (orderResult.error) return { allowed: false, error: orderResult.error.message, status: 500 };
    const order = orderResult.data as OrderAccessRow | null;
    if (!order) return denied();

    let warehouseIds = [scope.warehouseId];
    if (auth.roleCode === RoleCode.DISPATCHER && scope.warehouseLevel === WarehouseLevelCode.PROVINCE) {
      const provinceWarehouses = await fetchAllRows<{ id: string }>(async (from, to) => await supabase
        .from("warehouses")
        .select("id")
        .eq("province", scope.province ?? "")
        .eq("status", WarehouseStatusCode.ACTIVE)
        .order("id", { ascending: true })
        .range(from, to));
      if (provinceWarehouses.error) return { allowed: false, error: provinceWarehouses.error, status: 500 };
      warehouseIds = provinceWarehouses.rows.map((warehouse) => warehouse.id);
    }

    if (warehouseIds.length === 0) return denied();
    if ([order.pickup_warehouse_id, order.delivery_warehouse_id].some((id) => id && warehouseIds.includes(id))) {
      return allowed();
    }

    const legChecks = await Promise.all(
      Array.from({ length: Math.ceil(warehouseIds.length / 100) }, (_, index) => {
        const batch = warehouseIds.slice(index * 100, (index + 1) * 100);
        const warehouseFilter = batch.join(",");
        return supabase.from("shipment_legs")
          .select("id")
          .eq("order_id", orderId)
          .or(`from_warehouse_id.in.(${warehouseFilter}),to_warehouse_id.in.(${warehouseFilter})`)
          .limit(1)
          .maybeSingle();
      }),
    );
    const legError = legChecks.find((result) => result.error)?.error;
    if (legError) return { allowed: false, error: legError.message, status: 500 };
    return legChecks.some((result) => result.data) ? allowed() : denied();
  }

  if (auth.roleCode === RoleCode.DELIVERY_STAFF) {
    const [orderResult, deliveryResult, legResult] = await Promise.all([
      orderQuery(),
      supabase.from("deliveries").select("id")
        .eq("order_id", orderId).eq("delivery_staff_id", auth.userId).is("shipment_leg_id", null).limit(1).maybeSingle(),
      supabase.from("shipment_legs").select("id")
        .eq("order_id", orderId).eq("assigned_staff_id", auth.userId).limit(1).maybeSingle(),
    ]);
    if (orderResult.error || deliveryResult.error || legResult.error) {
      return { allowed: false, error: orderResult.error?.message ?? deliveryResult.error?.message ?? legResult.error?.message ?? "Không thể kiểm tra quyền truy cập", status: 500 };
    }
    if (!orderResult.data || (!deliveryResult.data && !legResult.data)) return denied();
    return allowed();
  }

  return denied();
}
