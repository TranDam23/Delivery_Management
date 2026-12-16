// API /api/orders/export: Xuất danh sách đơn ra CSV.

import type { NextRequest } from "next/server";
import { OrderStatusCode, RoleCode } from "@delivery/shared";
import { fail } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { csvResponse, exportFilename, toCsv } from "@/lib/csv";
import { getVisibleOrderIds } from "@/lib/order-access";
import { collectOrderIds } from "@/lib/order-export";
import { addressText, relationValue, statusLabel } from "@/lib/order-ui";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Tối đa số đơn mỗi lần xuất, để tệp và thời gian xử lý nằm trong giới hạn của máy chủ. */
const MAX_EXPORT_ROWS = 5000;
/** Số đơn đọc chi tiết mỗi lần. */
const DETAIL_BATCH = 200;

/** Đổi ngày thành mốc thời gian giờ Việt Nam để lọc. */
function dateOnlyBoundary(value: string | null, endExclusive = false): string | null | undefined {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return new Date(Date.UTC(year, month - 1, day + (endExclusive ? 1 : 0)) - 7 * 60 * 60 * 1000).toISOString();
}

/** Định dạng thời gian theo giờ Việt Nam. */
function formatLocal(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "";
}

/**
 * GET /api/orders/export — xuất danh sách đơn hàng (đúng bộ lọc đang xem) ra tệp CSV mở được bằng Excel.
 * Chỉ Admin và điều phối viên; phạm vi dữ liệu giống danh sách đơn (điều phối viên chỉ thấy kho/tỉnh phụ trách).
 */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);

  const params = request.nextUrl.searchParams;
  const statusCode = params.get("status");
  const searchTerm = params.get("q")?.trim() || null;
  const fromDate = params.get("from");
  const toDate = params.get("to");
  const createdFrom = dateOnlyBoundary(fromDate);
  const createdBefore = dateOnlyBoundary(toDate, true);
  if (searchTerm && searchTerm.length > 100) return fail("Từ khóa tìm kiếm không được vượt quá 100 ký tự", 400);
  if (createdFrom === undefined || createdBefore === undefined) return fail("Ngày lọc đơn hàng không hợp lệ", 400);
  if (fromDate && toDate && fromDate > toDate) return fail("Khoảng ngày lọc đơn hàng không hợp lệ", 400);
  const validStatusCodes: string[] = Object.values(OrderStatusCode);
  if (statusCode && !validStatusCodes.includes(statusCode)) return fail("Trạng thái đơn hàng không hợp lệ", 400);

  const supabase = getSupabaseServiceClient();
  const visible = await getVisibleOrderIds(supabase, auth);
  if (visible.error) {
    if (visible.status && visible.status < 500) return fail(visible.error, visible.status);
    console.error("Resolving order export access failed", { roleCode: auth.roleCode, error: visible.error });
    return fail("Không thể kiểm tra phạm vi đơn hàng.", 500);
  }
  const headers = ["Mã vận đơn", "Ngày tạo", "Trạng thái", "Dịch vụ", "Người gửi", "SĐT người gửi", "Địa chỉ lấy hàng", "Người nhận", "SĐT người nhận", "Địa chỉ giao hàng", "Kho lấy", "Kho giao", "Tiền COD (đ)", "Phí vận chuyển (đ)", "Ghi chú"];
  if (visible.ids && visible.ids.length === 0) {
    return csvResponse(exportFilename("don-hang"), toCsv(headers, []));
  }

  const { ids, error: matchingError } = await collectOrderIds((page, pageSize) => supabase.rpc("search_orders_page_filtered", {
    p_visible_order_ids: visible.ids,
    p_status_code: statusCode || null,
    p_search: searchTerm,
    p_created_from: createdFrom,
    p_created_before: createdBefore,
    p_page: page,
    p_page_size: pageSize,
  }), MAX_EXPORT_ROWS);
  if (matchingError) {
    console.error("Searching orders for export failed", { code: matchingError.code, message: matchingError.message });
    return fail("Không thể xuất danh sách đơn hàng.", 500);
  }

  const rows: Array<{ createdAt: string; cells: Array<unknown> }> = [];
  for (let offset = 0; offset < ids.length; offset += DETAIL_BATCH) {
    const { data, error } = await supabase.from("orders")
      .select(`id, tracking_code, service_type, cod_amount, total_fee, note, created_at,
        order_statuses(code, name),
        pickup_warehouse:warehouses!orders_pickup_warehouse_id_fkey(name),
        delivery_warehouse:warehouses!orders_delivery_warehouse_id_fkey(name),
        sender:contacts!orders_sender_id_fkey(name, phone),
        receiver:contacts!orders_receiver_id_fkey(name, phone),
        pickup_address:addresses!orders_pickup_address_id_fkey(id, recipient_name, phone, address_line, ward, district, province),
        delivery_address:addresses!orders_delivery_address_id_fkey(id, recipient_name, phone, address_line, ward, district, province)`)
      .in("id", ids.slice(offset, offset + DETAIL_BATCH));
    if (error) {
      console.error("Loading order export details failed", { code: error.code, message: error.message });
      return fail("Không thể xuất danh sách đơn hàng.", 500);
    }
    for (const order of data ?? []) {
      rows.push({ createdAt: order.created_at, cells: [
        order.tracking_code,
        formatLocal(order.created_at),
        statusLabel(order.order_statuses),
        order.service_type,
        relationValue(order.sender)?.name ?? "",
        relationValue(order.pickup_address)?.phone ?? relationValue(order.sender)?.phone ?? "",
        addressText(relationValue(order.pickup_address)),
        relationValue(order.receiver)?.name ?? "",
        relationValue(order.delivery_address)?.phone ?? relationValue(order.receiver)?.phone ?? "",
        addressText(relationValue(order.delivery_address)),
        relationValue(order.pickup_warehouse)?.name ?? "",
        relationValue(order.delivery_warehouse)?.name ?? "",
        Number(order.cod_amount) || 0,
        Number(order.total_fee) || 0,
        order.note ?? "",
      ] });
    }
  }
  // Giữ thứ tự mới nhất trước như danh sách đơn.
  rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return csvResponse(exportFilename("don-hang"), toCsv(headers, rows.map((row) => row.cells)));
}
