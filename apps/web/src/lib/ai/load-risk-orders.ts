// Đọc các đơn đang vận chuyển để chấm rủi ro.

import { RoleCode, type AuthTokenPayload } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getVisibleOrderIds } from "@/lib/order-access";
import { relationValue } from "@/lib/order-ui";
import { routeZone, type ZoneWarehouse } from "@/lib/tracking-estimate";
import type { RiskLegInput, RiskOrderInput } from "@/lib/ai/delivery-risk-rules";

/** Giới hạn số đơn đang vận chuyển được phân tích mỗi lần để thời gian phản hồi ổn định. */
export const MAX_RISK_ORDERS = 400;
/** Số mã đơn tối đa trong một truy vấn. */
const CHUNK = 150;

/** Dòng đơn hàng đọc từ database. */
interface OrderRow {
  id: string;
  tracking_code: string;
  service_type: string;
  cod_amount: number | null;
  created_at: string;
  updated_at: string;
  expected_delivery_date: string | null;
  order_statuses: { code: string; name: string } | { code: string; name: string }[] | null;
  pickup_warehouse: ZoneWarehouse | ZoneWarehouse[] | null;
  delivery_warehouse: ZoneWarehouse | ZoneWarehouse[] | null;
}

/** Các cột cần đọc. */
const ORDER_SELECT = `id, tracking_code, service_type, cod_amount, created_at, updated_at, expected_delivery_date,
  order_statuses!inner(code, name, is_final),
  pickup_warehouse:warehouses!orders_pickup_warehouse_id_fkey(province, region_code),
  delivery_warehouse:warehouses!orders_delivery_warehouse_id_fkey(province, region_code)`;

/** Chia danh sách thành phần nhỏ. */
function chunked<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += CHUNK) out.push(items.slice(index, index + CHUNK));
  return out;
}

/**
 * Các đơn chưa kết thúc trong phạm vi của người xem (admin: toàn hệ thống; điều phối viên: kho/tỉnh phụ trách),
 * kèm các chặng để đánh giá tiến độ. Chỉ đọc dữ liệu.
 */
export async function loadActiveOrdersForRisk(auth: AuthTokenPayload): Promise<{ orders: RiskOrderInput[]; error: string | null; status: number }> {
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) {
    return { orders: [], error: "Forbidden", status: 403 };
  }
  const db = getSupabaseServiceClient();
  const rows: OrderRow[] = [];

  if (auth.roleCode === RoleCode.ADMIN) {
    const { data, error } = await db.from("orders").select(ORDER_SELECT)
      .eq("order_statuses.is_final", false)
      .order("created_at", { ascending: true })
      .limit(MAX_RISK_ORDERS);
    if (error) return { orders: [], error: "Không thể tải danh sách đơn.", status: 500 };
    rows.push(...((data ?? []) as unknown as OrderRow[]));
  } else {
    const scope = await getVisibleOrderIds(db, auth);
    if (scope.error) return { orders: [], error: scope.error === "Forbidden" ? "Forbidden" : "Không thể kiểm tra phạm vi phụ trách.", status: scope.status ?? 500 };
    for (const ids of chunked(scope.ids ?? [])) {
      if (rows.length >= MAX_RISK_ORDERS) break;
      const { data, error } = await db.from("orders").select(ORDER_SELECT)
        .in("id", ids)
        .eq("order_statuses.is_final", false);
      if (error) return { orders: [], error: "Không thể tải danh sách đơn.", status: 500 };
      rows.push(...((data ?? []) as unknown as OrderRow[]));
    }
    rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
    rows.length = Math.min(rows.length, MAX_RISK_ORDERS);
  }

  const legsByOrder = new Map<string, RiskLegInput[]>();
  for (const ids of chunked(rows.map((row) => row.id))) {
    const { data, error } = await db.from("shipment_legs")
      .select("order_id, leg_type, status, sequence_no, is_return, attempt_no, assigned_staff_id, assigned_at, completed_at, updated_at")
      .in("order_id", ids);
    if (error) return { orders: [], error: "Không thể tải chặng vận chuyển.", status: 500 };
    for (const leg of data ?? []) {
      const list = legsByOrder.get(leg.order_id) ?? [];
      list.push({
        legType: leg.leg_type,
        status: leg.status,
        sequenceNo: leg.sequence_no,
        isReturn: leg.is_return,
        attemptNo: leg.attempt_no,
        assignedStaffId: leg.assigned_staff_id,
        assignedAt: leg.assigned_at,
        completedAt: leg.completed_at,
        updatedAt: leg.updated_at,
      });
      legsByOrder.set(leg.order_id, list);
    }
  }

  /** Danh sách đơn đã đổi sang dạng đầu vào chấm rủi ro. */
  const orders = rows.map((row): RiskOrderInput => {
    const status = relationValue(row.order_statuses);
    return {
      id: row.id,
      trackingCode: row.tracking_code,
      serviceType: row.service_type,
      statusCode: status?.code ?? "UNKNOWN",
      statusName: status?.name ?? status?.code ?? "Không rõ",
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      expectedDeliveryDate: row.expected_delivery_date,
      zone: routeZone(relationValue(row.pickup_warehouse), relationValue(row.delivery_warehouse)),
      codAmount: Number(row.cod_amount ?? 0),
      legs: legsByOrder.get(row.id) ?? [],
    };
  });
  return { orders, error: null, status: 200 };
}
