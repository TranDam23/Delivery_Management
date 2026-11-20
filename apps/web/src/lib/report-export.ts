import type { ExportTable } from "@/lib/export-table";
import { addressText, formatDateTime, relationValue, statusLabel, type OrderListItem } from "@/lib/order-ui";

export function orderExportTable(items: OrderListItem[]): ExportTable {
  return {
    name: "Danh sách đơn",
    title: "Danh sách đơn hàng",
    columns: [
      { header: "Mã vận đơn", width: 22 },
      { header: "Ngày tạo", width: 18 },
      { header: "Người gửi", width: 22 },
      { header: "SĐT người gửi", width: 15 },
      { header: "Người nhận", width: 22 },
      { header: "SĐT người nhận", width: 15 },
      { header: "Địa chỉ nhận", width: 44 },
      { header: "Kho lấy hàng", width: 24 },
      { header: "Kho giao cuối", width: 24 },
      { header: "Trạng thái", width: 18 },
      { header: "Phí vận chuyển (VND)", width: 20, align: "right" },
    ],
    rows: items.map((order) => [
      order.tracking_code,
      formatDateTime(order.created_at),
      relationValue(order.sender)?.name ?? "",
      relationValue(order.pickup_address)?.phone ?? relationValue(order.sender)?.phone ?? "",
      relationValue(order.receiver)?.name ?? "",
      relationValue(order.delivery_address)?.phone ?? relationValue(order.receiver)?.phone ?? "",
      addressText(relationValue(order.delivery_address)),
      relationValue(order.pickup_warehouse)?.name ?? "",
      relationValue(order.delivery_warehouse)?.name ?? "",
      statusLabel(order.order_statuses),
      Number(order.total_fee) || 0,
    ]),
  };
}

export interface StatsExportInput {
  period: "day" | "month";
  totalOrders: number;
  inProgressOrders: number;
  deliveredOrders: number;
  failedOrders: number;
  returnedOrders: number;
  cancelledOrders: number;
  lateOrders: number;
  successRate: number;
  completionSuccessRate: number;
  byStatus: Record<string, number>;
  series: Array<{ key: string; created: number; delivered: number; failed: number; returned: number; late: number }>;
}

function bucketLabel(key: string, period: "day" | "month"): string {
  const [year, month, day] = key.split("-").map(Number);
  return period === "day"
    ? `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`
    : `${String(month).padStart(2, "0")}/${year}`;
}

export function statsExportTables(stats: StatsExportInput): ExportTable[] {
  return [
    {
      name: "Tổng quan",
      title: "Chỉ số tổng quan",
      columns: [{ header: "Chỉ số", width: 46 }, { header: "Giá trị", width: 16, align: "right" }],
      rows: [
        ["Tổng số đơn trong kỳ", stats.totalOrders],
        ["Đang xử lý hiện tại", stats.inProgressOrders],
        ["Giao thành công", stats.deliveredOrders],
        ["Giao thất bại", stats.failedOrders],
        ["Hoàn hàng", stats.returnedOrders],
        ["Đã hủy", stats.cancelledOrders],
        ["Đơn trễ hạn", stats.lateOrders],
        ["Tỷ lệ giao thành công trên tổng đơn (%)", stats.successRate],
        ["Tỷ lệ thành công trên đơn đã có kết quả cuối (%)", stats.completionSuccessRate],
      ],
    },
    {
      name: "Theo trạng thái",
      title: "Số đơn theo trạng thái",
      columns: [{ header: "Trạng thái", width: 28 }, { header: "Số đơn", width: 12, align: "right" }],
      rows: Object.entries(stats.byStatus).map(([code, count]) => [statusLabel({ code, name: code }), count]),
    },
    {
      name: stats.period === "day" ? "Theo ngày" : "Theo tháng",
      title: stats.period === "day" ? "Đơn theo ngày tạo" : "Đơn theo tháng tạo",
      columns: [
        { header: stats.period === "day" ? "Ngày" : "Tháng", width: 14 },
        { header: "Đã tạo", width: 10, align: "right" },
        { header: "Thành công", width: 12, align: "right" },
        { header: "Thất bại", width: 10, align: "right" },
        { header: "Hoàn", width: 8, align: "right" },
        { header: "Trễ hạn", width: 10, align: "right" },
      ],
      rows: stats.series.map((bucket) => [bucketLabel(bucket.key, stats.period), bucket.created, bucket.delivered, bucket.failed, bucket.returned, bucket.late]),
    },
  ];
}
