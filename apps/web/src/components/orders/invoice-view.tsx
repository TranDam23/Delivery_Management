// Hiển thị hóa đơn.

"use client";

import { ArrowLeft, Download, FileText, Mail, Printer, Tag } from "lucide-react";
import JsBarcode from "jsbarcode";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { downloadElementAsPdf, elementAsPdfBase64 } from "@/lib/download-pdf";
import { formatDateTime, formatVnd } from "@/lib/order-ui";
import type { InvoiceData } from "@/lib/invoice";

interface InvoiceResponse {
  invoice: InvoiceData;
  emailEnabled: boolean;
}

interface QrResponse {
  trackingCode: string;
  qrDataUrl: string;
}

type View = "label" | "invoice";

/**
 * Phiếu gửi hàng (kiểu vận đơn TikTok Shop, có mã QR của đơn) và hóa đơn vận chuyển:
 * xem, in (hoặc lưu PDF qua hộp thoại in của trình duyệt) và gửi email hóa đơn.
 */
export function InvoiceView({ orderId }: { orderId: string }): React.JSX.Element {
  const [data, setData] = useState<InvoiceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<View>("label");
  const documentRef = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);

  // Mỗi đơn chỉ có một mã QR (cùng mã dùng khi nhập kho, xuất kho và giao hàng).
  useEffect(() => {
    let active = true;
    apiFetch<QrResponse>(`/api/orders/${encodeURIComponent(orderId)}/qr`)
      .then((result) => { if (active) setQr(result.qrDataUrl); })
      .catch(() => { /* Không có QR vẫn in được phiếu bằng mã vận đơn. */ });
    return () => { active = false; };
  }, [orderId]);

  useEffect(() => {
    let active = true;
    apiFetch<InvoiceResponse>(`/api/orders/${encodeURIComponent(orderId)}/invoice`)
      .then((result) => { if (active) setData(result); })
      .catch((caught: unknown) => { if (active) setError(caught instanceof Error ? caught.message : "Không tải được hóa đơn."); });
    return () => { active = false; };
  }, [orderId]);

  /** PDF của phiếu/hóa đơn đang xem, để đính kèm email. Tạo lỗi thì vẫn gửi email không kèm tệp. */
  async function buildAttachment(): Promise<{ kind: View; contentBase64: string } | undefined> {
    const element = documentRef.current?.firstElementChild;
    if (!(element instanceof HTMLElement)) return undefined;
    try {
      return { kind: view, contentBase64: await elementAsPdfBase64(element, view === "label" ? "label" : "a4") };
    } catch (caught) {
      console.error(caught);
      return undefined;
    }
  }

  /** Lưu trên thiết bị. */
  async function saveToDevice(): Promise<void> {
    const element = documentRef.current?.firstElementChild;
    if (!(element instanceof HTMLElement) || !data) return;
    setSaving(true);
    setSaveError(null);
    try {
      const name = view === "label" ? `phieu-gui-${data.invoice.trackingCode}.pdf` : `hoa-don-${data.invoice.invoiceNumber}.pdf`;
      await downloadElementAsPdf(element, name, view === "label" ? "label" : "a4");
    } catch (caught) {
      console.error(caught);
      setSaveError("Không lưu được tệp PDF. Bạn có thể dùng nút In rồi chọn \"Lưu thành PDF\".");
    } finally {
      setSaving(false);
    }
  }

  if (error) return <main className="p-6 text-sm text-dt-red">{error}</main>;
  if (!data) return <main className="p-6 text-sm text-dt-muted">Đang tải hóa đơn...</main>;
  const { invoice } = data;

  return (
    <main className="min-h-screen bg-dt-bg px-4 py-6 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-[800px] flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="secondary" onClick={() => window.history.back()}><ArrowLeft size={14} /> Quay lại</Button>
        <div className="flex flex-wrap gap-2">
          <Button variant={view === "label" ? "primary" : "secondary"} onClick={() => setView("label")}><Tag size={14} /> Phiếu gửi hàng</Button>
          <Button variant={view === "invoice" ? "primary" : "secondary"} onClick={() => setView("invoice")}><FileText size={14} /> Hóa đơn</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => void saveToDevice()} disabled={saving}><Download size={14} /> {saving ? "Đang tạo PDF..." : "Lưu về máy (PDF)"}</Button>
          <Button variant="secondary" onClick={() => { setNotice(null); setEmailOpen(true); }} disabled={!data.emailEnabled} title={data.emailEnabled ? undefined : "Hệ thống chưa cấu hình gửi email"}><Mail size={14} /> Gửi hóa đơn qua email</Button>
          <Button onClick={() => window.print()}><Printer size={14} /> {view === "label" ? "In phiếu gửi hàng" : "In hóa đơn"}</Button>
        </div>
      </div>
      {!data.emailEnabled ? <p className="mx-auto mb-3 max-w-[800px] text-[11px] text-dt-muted print:hidden">Gửi email chưa khả dụng vì máy chủ chưa cấu hình SMTP.</p> : null}
      {notice ? <p className="mx-auto mb-3 max-w-[800px] rounded-md border border-dt-green/40 bg-dt-green/10 px-3 py-2 text-[12px] print:hidden">{notice}</p> : null}

      {saveError ? <p role="alert" className="mx-auto mb-3 max-w-[800px] rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200 print:hidden">{saveError}</p> : null}

      <div ref={documentRef}>
      {view === "label" ? <ShippingLabel invoice={invoice} qr={qr} /> : <article className="mx-auto max-w-[800px] rounded-lg bg-white p-8 text-[13px] text-gray-900 shadow-lg print:max-w-none print:rounded-none print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-300 pb-4">
          <div>
            <h1 className="text-xl font-bold">HÓA ĐƠN VẬN CHUYỂN</h1>
            <p className="mt-1 text-gray-600">DeliverTrust</p>
          </div>
          <div className="text-right text-[12px]">
            <p>Số hóa đơn: <strong>{invoice.invoiceNumber}</strong></p>
            <p>Ngày tạo đơn: {formatDateTime(invoice.orderCreatedAt)}</p>
            <p>Ngày lập: {formatDateTime(invoice.issuedAt)}</p>
          </div>
        </header>

        <section className="mt-4 grid gap-4 sm:grid-cols-2">
          <Party title="Người gửi" party={invoice.sender} />
          <Party title="Người nhận" party={invoice.receiver} />
        </section>

        <p className="mt-4 text-[12px]">Mã vận đơn: <strong>{invoice.trackingCode}</strong> · Dịch vụ: {invoice.serviceLabel} · Trạng thái: {invoice.statusName}</p>

        <table className="mt-4 w-full border-collapse text-left text-[12px]">
          <thead><tr className="bg-gray-100"><th className="border border-gray-300 px-2 py-2">Hàng hóa</th><th className="border border-gray-300 px-2 py-2 text-right">SL</th><th className="border border-gray-300 px-2 py-2 text-right">Khối lượng</th><th className="border border-gray-300 px-2 py-2 text-right">Khai giá</th></tr></thead>
          <tbody>
            {invoice.items.map((item, index) => (
              <tr key={index}>
                <td className="border border-gray-300 px-2 py-2">{item.name}{item.type ? <span className="block text-[11px] text-gray-500">{item.type}</span> : null}</td>
                <td className="border border-gray-300 px-2 py-2 text-right">{item.quantity}</td>
                <td className="border border-gray-300 px-2 py-2 text-right">{item.weightKg === null ? "—" : `${item.weightKg} kg`}</td>
                <td className="border border-gray-300 px-2 py-2 text-right">{item.declaredValue === null ? "—" : formatVnd(item.declaredValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <table className="mt-4 ml-auto w-full max-w-[420px] border-collapse text-[13px]">
          <tbody>
            <tr><td className="px-2 py-1">Phí vận chuyển</td><td className="px-2 py-1 text-right font-semibold">{formatVnd(invoice.shippingFee)}</td></tr>
            <tr><td className="px-2 py-1 text-[11px] text-gray-600" colSpan={2}>{[invoice.shippingFeePayer, invoice.shippingPaymentMethod, invoice.shippingPaid ? "Đã xác nhận thanh toán" : "Chưa xác nhận thanh toán"].filter(Boolean).join(" · ")}</td></tr>
            <tr className="border-t border-gray-300"><td className="px-2 py-1">Tiền thu hộ COD</td><td className="px-2 py-1 text-right">{formatVnd(invoice.codAmount)}</td></tr>
            <tr><td className="px-2 pb-1 text-[11px] text-gray-600" colSpan={2}>COD là tiền hộ người gửi, tách riêng khỏi phí vận chuyển.</td></tr>
            <tr className="border-t-2 border-gray-900 text-[15px] font-bold"><td className="px-2 py-2">Tổng thu người nhận</td><td className="px-2 py-2 text-right">{formatVnd(invoice.receiverTotal)}</td></tr>
          </tbody>
        </table>

        {invoice.note ? <p className="mt-4 text-[12px]"><strong>Ghi chú:</strong> {invoice.note}</p> : null}
        <p className="mt-8 border-t border-gray-300 pt-3 text-[11px] text-gray-500">Hóa đơn này do hệ thống DeliverTrust lập tự động, dùng để đối chiếu cước vận chuyển và không có giá trị khấu trừ thuế.</p>
      </article>}
      </div>

      {emailOpen ? <EmailDialog orderId={orderId} documentName={view === "label" ? "phiếu gửi hàng" : "hóa đơn"} buildAttachment={buildAttachment} onClose={() => setEmailOpen(false)} onSent={(message) => { setEmailOpen(false); setNotice(message); }} /> : null}
    </main>
  );
}

/** Tách "phường, tỉnh" từ chuỗi địa chỉ để in mã tuyến trên phiếu. */
function routePart(address: string, fromEnd: number): string {
  const parts = address.split(",").map((part) => part.trim()).filter(Boolean);
  return parts[parts.length - fromEnd] ?? "—";
}

/** Mã vạch Code 128 của mã vận đơn (vẽ bằng SVG, co giãn theo chiều rộng phiếu). */
function Barcode({ value }: { value: string }): React.JSX.Element {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    try {
      JsBarcode(svg, value, { format: "CODE128", displayValue: false, margin: 0, height: 64, width: 2 });
      const width = svg.getAttribute("width");
      const height = svg.getAttribute("height");
      if (width && height) svg.setAttribute("viewBox", `0 0 ${parseFloat(width)} ${parseFloat(height)}`);
      svg.removeAttribute("width");
      svg.removeAttribute("height");
      svg.setAttribute("preserveAspectRatio", "none");
    } catch {
      // Mã không mã hóa được: để trống, vẫn còn QR và mã chữ.
    }
  }, [value]);
  return <svg ref={ref} role="img" aria-label={`Mã vạch ${value}`} className="h-[64px] w-full" />;
}

/**
 * Phiếu gửi hàng khổ nhỏ, bố cục giống vận đơn TikTok Shop / J&T: hàng đầu 3 ô, mã vạch, mã phân tuyến lớn,
 * cột trái thông tin người gửi/nhận, cột phải số kiện + mã QR, hàng dưới khối lượng/nội dung/cước và ô COD.
 */
function ShippingLabel({ invoice, qr }: { invoice: InvoiceData; qr: string | null }): React.JSX.Element {
  /** Tổng khối lượng hàng. */
  const totalWeight = invoice.items.reduce((sum, item) => sum + (item.weightKg ?? 0) * item.quantity, 0);
  /** Số mặt hàng. */
  const itemCount = invoice.items.reduce((sum, item) => sum + item.quantity, 0);
  const toWard = routePart(invoice.receiver.address, 2);
  const toProvince = routePart(invoice.receiver.address, 1);
  const fromProvince = routePart(invoice.sender.address, 1);
  const serviceCode = invoice.serviceLabel.normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).map((word) => word[0] ?? "").join("").toUpperCase();
  const contents = invoice.items.map((item) => `${item.name}${item.type ? ` (${item.type})` : ""} x${item.quantity}`).join("; ");
  const cod = invoice.codAmount;

  return (
    <article className="mx-auto w-full max-w-[420px] border-2 border-gray-900 bg-white text-[11px] leading-snug text-gray-900 shadow-lg print:max-w-[100mm] print:shadow-none">
      {/* Hàng đầu: logo | dịch vụ | mã dịch vụ */}
      <div className="grid grid-cols-[1.1fr_1.4fr_0.8fr] border-b-2 border-gray-900">
        <div className="flex items-center gap-1.5 border-r-2 border-gray-900 px-2 py-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-gray-900 text-[10px] font-black text-white">DT</span>
          <span className="text-[13px] font-black">DeliverTrust</span>
        </div>
        <div className="flex items-center justify-center border-r-2 border-gray-900 px-2 py-2 text-center text-[13px] font-black uppercase italic text-red-600">Giao {invoice.serviceLabel}</div>
        <div className="flex items-center justify-center py-2 text-[20px] font-black">{serviceCode}</div>
      </div>

      {/* Mã vạch + mã vận đơn */}
      <div className="border-b-2 border-gray-900 px-4 pt-3 text-center">
        <Barcode value={invoice.trackingCode} />
        <p className="py-1 font-mono text-[12px] tracking-wide">{invoice.trackingCode}</p>
      </div>

      {/* Mã phân tuyến lớn (phường/tỉnh đích) */}
      <div className="border-b-2 border-gray-900 px-2 py-3 text-center">
        <p className="truncate text-[26px] font-black uppercase leading-none">{toWard}</p>
        <p className="mt-1 truncate text-[11px] font-semibold uppercase text-gray-600">{fromProvince} → {toProvince}</p>
      </div>

      {/* Người gửi / người nhận | số kiện + QR */}
      <div className="grid grid-cols-[1.9fr_1fr] border-b-2 border-gray-900">
        <div className="border-r-2 border-gray-900">
          <div className="border-b border-gray-900 px-2 py-2">
            <p className="text-[10px] text-gray-600">Thông tin người gửi:</p>
            <p className="font-bold">{invoice.sender.name} · {invoice.sender.phone}</p>
            <p>{invoice.sender.address}</p>
          </div>
          <div className="px-2 py-2">
            <p className="text-[10px] text-gray-600">Thông tin người nhận:</p>
            <p className="text-[13px] font-black">{invoice.receiver.name} · {invoice.receiver.phone}</p>
            <p className="text-[12px] font-semibold">{invoice.receiver.address}</p>
          </div>
        </div>
        <div className="flex flex-col">
          <div className="flex flex-1 flex-col items-center justify-center border-b border-gray-900 py-1">
            <span className="text-[10px] text-gray-600">Số lượng</span>
            <span className="text-[30px] font-black leading-none">{itemCount}</span>
          </div>
          <div className="flex items-center justify-center p-1.5">
            {qr
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={qr} alt={`Mã QR của đơn ${invoice.trackingCode}`} className="h-[92px] w-[92px]" />
              : <span className="px-1 text-center text-[10px] text-gray-500">Không tải được mã QR</span>}
          </div>
        </div>
      </div>

      {/* Khối lượng, nội dung, cước | COD + chữ ký */}
      <div className="grid grid-cols-[1.9fr_1fr] border-b-2 border-gray-900">
        <div className="space-y-1 border-r-2 border-gray-900 px-2 py-2">
          <p>TL tính phí: <strong>{totalWeight > 0 ? `${Math.round(totalWeight * 1000) / 1000} KG` : "—"}</strong></p>
          <p>Nội dung hàng hóa: <strong>{contents || "—"}</strong></p>
          <p>PTTT/Tổng cước phí: <strong>{[invoice.shippingPaymentMethod, formatVnd(invoice.shippingFee)].filter(Boolean).join(" · ")}</strong>{invoice.shippingFeePayer ? ` (${invoice.shippingFeePayer})` : ""}</p>
          <p>Thanh toán cước: <strong>{invoice.shippingPaid ? "Đã thanh toán" : "Chưa thanh toán"}</strong></p>
        </div>
        <div className="flex flex-col">
          <div className="border-b border-gray-900 px-2 py-2">
            <p className="text-[10px] text-gray-600">Tiền thu hộ:</p>
            <p className="text-[22px] font-black leading-tight">{cod > 0 ? "COD" : "0 đ"}</p>
            {cod > 0 ? <p className="text-[13px] font-black">{formatVnd(cod)}</p> : <p className="text-[10px] text-gray-600">Không thu hộ</p>}
          </div>
          <div className="min-h-[56px] flex-1 px-2 py-2">
            <p className="text-[10px] text-gray-600">Người nhận ký:</p>
          </div>
        </div>
      </div>

      {/* Tổng tiền shipper phải thu khi giao */}
      <div className="flex items-center justify-between border-b-2 border-gray-900 px-2 py-2">
        <span className="text-[12px] font-black uppercase">Tổng thu người nhận</span>
        <span className="text-[20px] font-black">{formatVnd(invoice.receiverTotal)}</span>
      </div>

      {/* Nhận xét */}
      <div className="min-h-[44px] px-2 py-2">
        <p><span className="text-gray-600">Nhận xét:</span> {invoice.note ?? ""}</p>
        <p className="mt-1 text-[9px] text-gray-500">Ngày tạo đơn {formatDateTime(invoice.orderCreatedAt)} · Quét mã QR khi nhập kho, xuất kho và giao hàng.</p>
      </div>
    </article>
  );
}

/** Thông tin một bên trên hóa đơn. */
function Party({ title, party }: { title: string; party: InvoiceData["sender"] }): React.JSX.Element {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-gray-500">{title}</p>
      <p className="font-semibold">{party.name}</p>
      <p>{party.phone}</p>
      <p className="text-[12px] text-gray-700">{party.address}</p>
    </div>
  );
}

/** Hộp thoại gửi hóa đơn qua email. */
function EmailDialog({ orderId, documentName, buildAttachment, onClose, onSent }: { orderId: string; documentName: string; buildAttachment: () => Promise<{ kind: View; contentBase64: string } | undefined>; onClose: () => void; onSent: (message: string) => void }): React.JSX.Element {
  const [attach, setAttach] = useState(true);
  const [to, setTo] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Gửi yêu cầu lên server. */
  async function send(): Promise<void> {
    setError(null);
    const address = to.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { setError("Vui lòng nhập email hợp lệ."); return; }
    setSending(true);
    try {
      const attachment = attach ? await buildAttachment() : undefined;
      const result = await apiFetch<{ attached: boolean; attachmentSkipped: boolean }>(`/api/orders/${encodeURIComponent(orderId)}/invoice/email`, { method: "POST", body: JSON.stringify({ to: address, attachment }) });
      onSent(result.attached
        ? `Đã gửi hóa đơn kèm tệp PDF ${documentName} tới ${address}.`
        : result.attachmentSkipped
          ? `Đã gửi hóa đơn tới ${address}, không kèm tệp: chỉ đính kèm được khi gửi về email tài khoản của bạn.`
          : attach ? `Đã gửi hóa đơn tới ${address}, nhưng không tạo được tệp PDF để đính kèm.` : `Đã gửi hóa đơn tới ${address}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không gửi được email.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal
      title="Gửi hóa đơn qua email"
      description="Khách hàng chỉ gửi được về email tài khoản của mình hoặc email người gửi/người nhận ghi trên đơn."
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose} disabled={sending}>Đóng</Button><Button onClick={() => void send()} disabled={sending}>{sending ? "Đang gửi..." : "Gửi hóa đơn"}</Button></>}
    >
      <div className="space-y-3">
        <TextField label="Email nhận hóa đơn" type="email" value={to} onChange={(event) => setTo(event.target.value)} autoFocus />
        <label className="flex items-center gap-2 text-[12px] text-dt-muted"><input type="checkbox" checked={attach} onChange={(event) => setAttach(event.target.checked)} /> Đính kèm tệp PDF {documentName} đang xem</label>
        {error ? <p className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}
      </div>
    </Modal>
  );
}
