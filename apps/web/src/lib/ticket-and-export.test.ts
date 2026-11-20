import { describe, expect, it } from "vitest";
import {
  TicketStatus,
  canTransitionTicket,
  isTicketStatus,
  ticketNeedsResponse,
  ticketTransitionsFrom,
} from "@delivery/shared";
import { neutralizeFormula, safeSheetName, tablesToPrintHtml, type ExportTable } from "./export-table";
import { orderExportTable, statsExportTables } from "./report-export";
import type { OrderListItem } from "./order-ui";

describe("vòng đời ticket", () => {
  it("cho đi tiếp từ chờ tiếp nhận và đang xử lý", () => {
    expect(canTransitionTicket(TicketStatus.OPEN, TicketStatus.IN_PROGRESS)).toBe(true);
    expect(canTransitionTicket(TicketStatus.OPEN, TicketStatus.RESOLVED)).toBe(true);
    expect(canTransitionTicket(TicketStatus.IN_PROGRESS, TicketStatus.REJECTED)).toBe(true);
  });

  it("không cho quay lại hoặc mở lại ticket đã đóng", () => {
    expect(canTransitionTicket(TicketStatus.IN_PROGRESS, TicketStatus.OPEN)).toBe(false);
    expect(ticketTransitionsFrom(TicketStatus.RESOLVED)).toEqual([]);
    expect(ticketTransitionsFrom(TicketStatus.REJECTED)).toEqual([]);
    expect(canTransitionTicket(TicketStatus.RESOLVED, TicketStatus.OPEN)).toBe(false);
  });

  it("chỉ bắt buộc phản hồi khi đóng ticket", () => {
    expect(ticketNeedsResponse(TicketStatus.RESOLVED)).toBe(true);
    expect(ticketNeedsResponse(TicketStatus.REJECTED)).toBe(true);
    expect(ticketNeedsResponse(TicketStatus.IN_PROGRESS)).toBe(false);
  });

  it("nhận diện trạng thái hợp lệ và từ chối giá trị lạ", () => {
    expect(isTicketStatus("open")).toBe(true);
    expect(isTicketStatus("closed")).toBe(false);
    expect(isTicketStatus("toString")).toBe(false);
    expect(isTicketStatus(null)).toBe(false);
  });
});

describe("xuất file", () => {
  it("chuẩn hóa tên sheet theo giới hạn của Excel", () => {
    expect(safeSheetName("A/B:C?*[x]")).toBe("A B C   x");
    expect(safeSheetName("x".repeat(50))).toHaveLength(31);
    expect(safeSheetName("   ")).toBe("Sheet");
  });

  it("vô hiệu hóa ô bắt đầu bằng ký tự công thức", () => {
    expect(neutralizeFormula("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(neutralizeFormula("+84900000000")).toBe("'+84900000000");
    expect(neutralizeFormula("@cmd")).toBe("'@cmd");
    expect(neutralizeFormula("DH2026")).toBe("DH2026");
    expect(neutralizeFormula(25000)).toBe(25000);
    expect(neutralizeFormula(null)).toBeNull();
  });

  it("escape nội dung khi dựng HTML để in", () => {
    const table: ExportTable = {
      name: "t",
      title: "Bảng <b>",
      columns: [{ header: "Tên" }, { header: "SL", align: "right" }],
      rows: [["<script>alert(1)</script>", 2], [null, 3]],
    };
    const html = tablesToPrintHtml("Báo cáo & thử", "phụ đề", [table]);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Báo cáo &amp; thử");
    expect(html).toContain('text-align:right');
  });

  it("dựng bảng danh sách đơn đúng số cột và giá trị phí", () => {
    const order = {
      id: "o1",
      tracking_code: "DH20261120ABC123",
      created_at: "2026-11-20T01:00:00.000Z",
      total_fee: 25000,
      order_statuses: { code: "CREATED", name: "Đã tạo" },
      sender: { id: "s", name: "An", phone: "0900000001" },
      receiver: { id: "r", name: "Bình", phone: "0900000002" },
      pickup_address: null,
      delivery_address: { id: "d", recipient_name: "Bình", phone: "0911111111", address_line: "2 Trần Phú", ward: "P1", district: null, province: "Đà Nẵng" },
    } as unknown as OrderListItem;
    const table = orderExportTable([order]);
    expect(table.rows).toHaveLength(1);
    const row = table.rows[0] ?? [];
    expect(row).toHaveLength(table.columns.length);
    expect(row[0]).toBe("DH20261120ABC123");
    expect(row[5]).toBe("0911111111");
    expect(row[table.columns.length - 1]).toBe(25000);
  });

  it("dựng ba bảng thống kê và đặt tên theo kỳ", () => {
    const tables = statsExportTables({
      period: "month",
      totalOrders: 10, inProgressOrders: 2, deliveredOrders: 6, failedOrders: 1, returnedOrders: 1,
      cancelledOrders: 0, lateOrders: 1, successRate: 60, completionSuccessRate: 75,
      byStatus: { DELIVERED: 6, CREATED: 4 },
      series: [{ key: "2026-11", created: 10, delivered: 6, failed: 1, returned: 1, late: 1 }],
    });
    expect(tables.map((table) => table.name)).toEqual(["Tổng quan", "Theo trạng thái", "Theo tháng"]);
    expect(tables[2]?.rows[0]?.[0]).toBe("11/2026");
    expect(tables[1]?.rows).toHaveLength(2);
  });
});
