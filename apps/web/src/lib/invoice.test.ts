import { describe, expect, it } from "vitest";
import { escapeHtml, invoiceEmailSubject, renderInvoiceEmailHtml, renderInvoiceEmailText, type InvoiceData, receiverTotalDue } from "./invoice";

const invoice: InvoiceData = {
  invoiceNumber: "HD-DH20261120ABC123",
  trackingCode: "DH20261120ABC123",
  orderCreatedAt: "2026-11-20T01:00:00.000Z",
  issuedAt: "2026-11-20T02:00:00.000Z",
  statusName: "Đã tạo đơn",
  serviceLabel: "Tiêu chuẩn",
  sender: { name: "Nguyễn <b>A</b>", phone: "0900000001", address: "1 Lê Lợi, Hà Nội" },
  receiver: { name: "Trần B", phone: "0900000002", address: "2 Trần Phú, Đà Nẵng" },
  items: [{ name: "Áo \"thun\"", type: "Hàng hóa", quantity: 2, weightKg: 0.5, declaredValue: 200000 }],
  shippingFee: 25000,
  shippingFeePayer: "Người gửi trả",
  shippingPaymentMethod: "Tiền mặt",
  shippingPaid: false,
  codAmount: 300000,
  receiverTotal: 300000,
  note: "Gọi trước <script>alert(1)</script>",
};

describe("escapeHtml", () => {
  it("thoát các ký tự đặc biệt của HTML", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
  });
});

describe("renderInvoiceEmailHtml", () => {
  const html = renderInvoiceEmailHtml(invoice, "https://example.com/tra-cuu/DH20261120ABC123");

  it("chứa mã vận đơn, số hóa đơn và liên kết tra cứu", () => {
    expect(html).toContain("HD-DH20261120ABC123");
    expect(html).toContain("DH20261120ABC123");
    expect(html).toContain("https://example.com/tra-cuu/DH20261120ABC123");
  });

  it("không để dữ liệu người dùng chèn thẻ HTML", () => {
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>A</b>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("bỏ liên kết tra cứu khi chưa cấu hình URL ứng dụng", () => {
    expect(renderInvoiceEmailHtml(invoice, null)).not.toContain("Tra cứu hành trình");
  });
});

describe("email văn bản thuần và tiêu đề", () => {
  it("có tiêu đề theo số hóa đơn và đủ phí vận chuyển, COD", () => {
    expect(invoiceEmailSubject(invoice)).toBe("Hóa đơn vận chuyển HD-DH20261120ABC123");
    const text = renderInvoiceEmailText(invoice, null);
    expect(text).toContain("Phí vận chuyển");
    expect(text).toContain("Tiền thu hộ COD");
  });
});

describe("receiverTotalDue", () => {
  const base = { codAmount: 50000, shippingFee: 20000, feePayer: "receiver", shippingPaid: false, statusCode: "CREATED" };

  it("người nhận trả phí thì cộng COD và phí", () => {
    expect(receiverTotalDue(base)).toBe(70000);
  });

  it("người gửi trả hoặc phí đã thu thì chỉ còn COD", () => {
    expect(receiverTotalDue({ ...base, feePayer: "sender" })).toBe(50000);
    expect(receiverTotalDue({ ...base, shippingPaid: true })).toBe(50000);
  });

  it("đơn hủy hoặc hoàn thì người nhận không phải trả", () => {
    expect(receiverTotalDue({ ...base, statusCode: "RETURNING" })).toBe(0);
    expect(receiverTotalDue({ ...base, statusCode: "CANCELLED" })).toBe(0);
  });
});
