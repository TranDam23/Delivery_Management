"use client";

import { ArrowLeft, Mail, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime, formatVnd } from "@/lib/order-ui";
import type { InvoiceData } from "@/lib/invoice";

interface InvoiceResponse {
  invoice: InvoiceData;
  emailEnabled: boolean;
}

/** Hóa đơn vận chuyển: xem, in (hoặc lưu PDF qua hộp thoại in của trình duyệt) và gửi email. */
export function InvoiceView({ orderId }: { orderId: string }): React.JSX.Element {
  const [data, setData] = useState<InvoiceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<InvoiceResponse>(`/api/orders/${encodeURIComponent(orderId)}/invoice`)
      .then((result) => { if (active) setData(result); })
      .catch((caught: unknown) => { if (active) setError(caught instanceof Error ? caught.message : "Không tải được hóa đơn."); });
    return () => { active = false; };
  }, [orderId]);

  if (error) return <main className="p-6 text-sm text-dt-red">{error}</main>;
  if (!data) return <main className="p-6 text-sm text-dt-muted">Đang tải hóa đơn...</main>;
  const { invoice } = data;

  return (
    <main className="min-h-screen bg-dt-bg px-4 py-6 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-[800px] flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="secondary" onClick={() => window.history.back()}><ArrowLeft size={14} /> Quay lại</Button>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => { setNotice(null); setEmailOpen(true); }} disabled={!data.emailEnabled} title={data.emailEnabled ? undefined : "Hệ thống chưa cấu hình gửi email"}><Mail size={14} /> Gửi email</Button>
          <Button onClick={() => window.print()}><Printer size={14} /> In hóa đơn</Button>
        </div>
      </div>
      {!data.emailEnabled ? <p className="mx-auto mb-3 max-w-[800px] text-[11px] text-dt-muted print:hidden">Gửi email chưa khả dụng vì máy chủ chưa cấu hình SMTP.</p> : null}
      {notice ? <p className="mx-auto mb-3 max-w-[800px] rounded-md border border-dt-green/40 bg-dt-green/10 px-3 py-2 text-[12px] print:hidden">{notice}</p> : null}

      <article className="mx-auto max-w-[800px] rounded-lg bg-white p-8 text-[13px] text-gray-900 shadow-lg print:max-w-none print:rounded-none print:shadow-none">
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
          </tbody>
        </table>

        {invoice.note ? <p className="mt-4 text-[12px]"><strong>Ghi chú:</strong> {invoice.note}</p> : null}
        <p className="mt-8 border-t border-gray-300 pt-3 text-[11px] text-gray-500">Hóa đơn này do hệ thống DeliverTrust lập tự động, dùng để đối chiếu cước vận chuyển và không có giá trị khấu trừ thuế.</p>
      </article>

      {emailOpen ? <EmailDialog orderId={orderId} onClose={() => setEmailOpen(false)} onSent={(to) => { setEmailOpen(false); setNotice(`Đã gửi hóa đơn tới ${to}.`); }} /> : null}
    </main>
  );
}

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

function EmailDialog({ orderId, onClose, onSent }: { orderId: string; onClose: () => void; onSent: (to: string) => void }): React.JSX.Element {
  const [to, setTo] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(): Promise<void> {
    setError(null);
    const address = to.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { setError("Vui lòng nhập email hợp lệ."); return; }
    setSending(true);
    try {
      await apiFetch(`/api/orders/${encodeURIComponent(orderId)}/invoice/email`, { method: "POST", body: JSON.stringify({ to: address }) });
      onSent(address);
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
        {error ? <p className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}
      </div>
    </Modal>
  );
}
