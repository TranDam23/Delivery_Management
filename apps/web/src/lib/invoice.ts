// Lập hóa đơn vận chuyển và nội dung email.

import type { getSupabaseServiceClient } from "@/lib/supabase/server";
import { addressText, formatDateTime, formatVnd, relationValue, statusLabel } from "@/lib/order-ui";
import { SHIPPING_FEE_PAYER_LABEL, SHIPPING_PAYMENT_METHOD_LABEL } from "@/lib/shipping-payment";

/** Client Supabase dùng khóa service. */
type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

/** Thông tin người gửi hoặc người nhận. */
export interface InvoiceParty {
  name: string;
  phone: string;
  address: string;
}

/** Một mặt hàng trên hóa đơn. */
export interface InvoiceItem {
  name: string;
  type: string | null;
  quantity: number;
  weightKg: number | null;
  declaredValue: number | null;
}

/** Dữ liệu hóa đơn vận chuyển của một đơn; dùng chung cho trang in và email. */
export interface InvoiceData {
  invoiceNumber: string;
  trackingCode: string;
  orderCreatedAt: string;
  issuedAt: string;
  statusName: string;
  serviceLabel: string;
  sender: InvoiceParty;
  receiver: InvoiceParty;
  items: InvoiceItem[];
  shippingFee: number;
  shippingFeePayer: string | null;
  shippingPaymentMethod: string | null;
  shippingPaid: boolean;
  codAmount: number;
  /** Số tiền người nhận phải trả khi nhận hàng. */
  receiverTotal: number;
  note: string | null;
}

/**
 * Tiền người nhận phải trả khi nhận hàng: COD, cộng phí vận chuyển nếu người nhận trả và chưa thanh toán.
 * Đơn hủy hoặc hoàn thì người nhận không phải trả gì.
 */
export function receiverTotalDue(input: { codAmount: number; shippingFee: number; feePayer: string | null; shippingPaid: boolean; statusCode: string | null }): number {
  if (["CANCELLED", "RETURNING", "RETURNED"].includes(input.statusCode ?? "")) return 0;
  return input.codAmount + (input.feePayer === "receiver" && !input.shippingPaid ? input.shippingFee : 0);
}

/** Tên tiếng Việt của loại dịch vụ. */
const SERVICE_LABEL: Record<string, string> = {
  standard: "Tiêu chuẩn",
  express: "Nhanh",
  same_day: "Trong ngày",
};

/** Đọc dữ liệu hóa đơn của một đơn. */
export async function loadInvoice(supabase: ServiceClient, orderId: string): Promise<InvoiceData | null> {
  const { data: order, error } = await supabase.from("orders")
    .select(`id, tracking_code, service_type, cod_amount, total_fee, shipping_fee_payer, shipping_payment_method,
      shipping_payment_status, note, created_at,
      order_statuses(code, name),
      order_items(item_name, item_type, quantity, weight, declared_value),
      sender:contacts!orders_sender_id_fkey(name, phone),
      receiver:contacts!orders_receiver_id_fkey(name, phone),
      pickup_address:addresses!orders_pickup_address_id_fkey(id, recipient_name, phone, address_line, ward, district, province),
      delivery_address:addresses!orders_delivery_address_id_fkey(id, recipient_name, phone, address_line, ward, district, province)`)
    .eq("id", orderId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!order) return null;

  const sender = relationValue(order.sender);
  const receiver = relationValue(order.receiver);
  const pickup = relationValue(order.pickup_address);
  const delivery = relationValue(order.delivery_address);
  const status = relationValue(order.order_statuses);

  return {
    invoiceNumber: `HD-${order.tracking_code}`,
    trackingCode: order.tracking_code,
    orderCreatedAt: order.created_at,
    issuedAt: new Date().toISOString(),
    statusName: statusLabel(status),
    serviceLabel: SERVICE_LABEL[order.service_type] ?? order.service_type,
    sender: { name: sender?.name ?? "—", phone: pickup?.phone ?? sender?.phone ?? "—", address: addressText(pickup) },
    receiver: { name: receiver?.name ?? "—", phone: delivery?.phone ?? receiver?.phone ?? "—", address: addressText(delivery) },
    items: (order.order_items ?? []).map((item) => ({
      name: item.item_name,
      type: item.item_type,
      quantity: item.quantity,
      weightKg: item.weight === null ? null : Number(item.weight),
      declaredValue: item.declared_value === null ? null : Number(item.declared_value),
    })),
    shippingFee: Number(order.total_fee) || 0,
    shippingFeePayer: order.shipping_fee_payer ? SHIPPING_FEE_PAYER_LABEL[order.shipping_fee_payer as "sender" | "receiver"] ?? null : null,
    shippingPaymentMethod: order.shipping_payment_method
      ? SHIPPING_PAYMENT_METHOD_LABEL[order.shipping_payment_method as "cash" | "vietqr" | "momo"] ?? null
      : null,
    shippingPaid: order.shipping_payment_status === "paid",
    codAmount: Number(order.cod_amount) || 0,
    receiverTotal: receiverTotalDue({
      codAmount: Number(order.cod_amount) || 0,
      shippingFee: Number(order.total_fee) || 0,
      feePayer: order.shipping_fee_payer,
      shippingPaid: order.shipping_payment_status === "paid",
      statusCode: status?.code ?? null,
    }),
    note: order.note,
  };
}

/** Thay ký tự đặc biệt để tránh chèn mã HTML. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Tiêu đề email hóa đơn. */
export function invoiceEmailSubject(invoice: InvoiceData): string {
  return `Hóa đơn vận chuyển ${invoice.invoiceNumber}`;
}

/** HTML dùng style nội tuyến vì các ứng dụng email không hỗ trợ stylesheet ngoài. */
export function renderInvoiceEmailHtml(invoice: InvoiceData, trackingUrl: string | null): string {
  const e = escapeHtml;
  const cell = "padding:8px 10px;border-bottom:1px solid #e5e7eb;font-size:13px;";
  const itemRows = invoice.items.map((item) => `<tr>
      <td style="${cell}">${e(item.name)}${item.type ? `<br><span style="color:#6b7280;font-size:11px;">${e(item.type)}</span>` : ""}</td>
      <td style="${cell}text-align:right;">${item.quantity}</td>
      <td style="${cell}text-align:right;">${item.weightKg === null ? "—" : `${item.weightKg} kg`}</td>
      <td style="${cell}text-align:right;">${item.declaredValue === null ? "—" : e(formatVnd(item.declaredValue))}</td>
    </tr>`).join("");
  /** Đoạn HTML thông tin một bên. */
  const party = (title: string, value: InvoiceParty) => `<td style="vertical-align:top;width:50%;padding:0 8px 0 0;">
      <p style="margin:0 0 4px;font-size:11px;text-transform:uppercase;color:#6b7280;">${title}</p>
      <p style="margin:0;font-size:14px;font-weight:600;">${e(value.name)}</p>
      <p style="margin:2px 0;font-size:13px;">${e(value.phone)}</p>
      <p style="margin:0;font-size:12px;color:#374151;">${e(value.address)}</p>
    </td>`;
  const paymentLine = [
    invoice.shippingFeePayer,
    invoice.shippingPaymentMethod,
    invoice.shippingPaid ? "Đã xác nhận thanh toán" : "Chưa xác nhận thanh toán",
  ].filter(Boolean).join(" · ");

  return `<!doctype html>
<html lang="vi"><body style="margin:0;background:#f3f4f6;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#111827;">
  <table role="presentation" width="100%" style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:8px;padding:24px;">
    <tr><td>
      <h1 style="margin:0;font-size:20px;">HÓA ĐƠN VẬN CHUYỂN</h1>
      <p style="margin:4px 0 16px;font-size:13px;color:#4b5563;">Số hóa đơn: <strong>${e(invoice.invoiceNumber)}</strong> · Lập lúc ${e(formatDateTime(invoice.issuedAt))}</p>
      <p style="margin:0 0 16px;font-size:13px;">Mã vận đơn: <strong>${e(invoice.trackingCode)}</strong> · Dịch vụ ${e(invoice.serviceLabel)} · Trạng thái: ${e(invoice.statusName)}</p>
      <table role="presentation" width="100%" style="margin-bottom:16px;"><tr>${party("Người gửi", invoice.sender)}${party("Người nhận", invoice.receiver)}</tr></table>
      <table role="presentation" width="100%" style="border-collapse:collapse;margin-bottom:16px;">
        <tr style="background:#f9fafb;"><th style="${cell}text-align:left;">Hàng hóa</th><th style="${cell}text-align:right;">SL</th><th style="${cell}text-align:right;">Khối lượng</th><th style="${cell}text-align:right;">Khai giá</th></tr>
        ${itemRows}
      </table>
      <table role="presentation" width="100%" style="border-collapse:collapse;">
        <tr><td style="${cell}">Phí vận chuyển</td><td style="${cell}text-align:right;font-weight:600;">${e(formatVnd(invoice.shippingFee))}</td></tr>
        <tr><td style="${cell}color:#6b7280;" colspan="2">${e(paymentLine)}</td></tr>
        <tr><td style="${cell}">Tiền thu hộ COD (tách riêng, không phải phí vận chuyển)</td><td style="${cell}text-align:right;">${e(formatVnd(invoice.codAmount))}</td></tr>
        <tr><td style="${cell}font-weight:700;">Tổng thu người nhận</td><td style="${cell}text-align:right;font-weight:700;">${e(formatVnd(invoice.receiverTotal))}</td></tr>
      </table>
      ${invoice.note ? `<p style="margin:16px 0 0;font-size:12px;color:#374151;"><strong>Ghi chú:</strong> ${e(invoice.note)}</p>` : ""}
      ${trackingUrl ? `<p style="margin:20px 0 0;font-size:13px;"><a href="${e(trackingUrl)}" style="color:#b45309;">Tra cứu hành trình đơn hàng</a></p>` : ""}
      <p style="margin:20px 0 0;font-size:11px;color:#9ca3af;">Email này được gửi tự động từ hệ thống DeliverTrust. Hóa đơn không có giá trị khấu trừ thuế.</p>
    </td></tr>
  </table>
</body></html>`;
}

/** Nội dung email dạng chữ thuần. */
export function renderInvoiceEmailText(invoice: InvoiceData, trackingUrl: string | null): string {
  const lines = [
    `HÓA ĐƠN VẬN CHUYỂN ${invoice.invoiceNumber}`,
    `Mã vận đơn: ${invoice.trackingCode} · Dịch vụ ${invoice.serviceLabel} · ${invoice.statusName}`,
    "",
    `Người gửi: ${invoice.sender.name} - ${invoice.sender.phone} - ${invoice.sender.address}`,
    `Người nhận: ${invoice.receiver.name} - ${invoice.receiver.phone} - ${invoice.receiver.address}`,
    "",
    ...invoice.items.map((item) => `- ${item.name} x${item.quantity}${item.weightKg === null ? "" : ` (${item.weightKg} kg)`}`),
    "",
    `Phí vận chuyển: ${formatVnd(invoice.shippingFee)}`,
    `Tiền thu hộ COD: ${formatVnd(invoice.codAmount)}`,
    `Tổng thu người nhận: ${formatVnd(invoice.receiverTotal)}`,
  ];
  if (trackingUrl) lines.push("", `Tra cứu hành trình: ${trackingUrl}`);
  return lines.join("\n");
}
