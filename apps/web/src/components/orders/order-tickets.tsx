"use client";

import { LifeBuoy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { TICKET_MESSAGE_MIN_LENGTH, TICKET_STATUS_LABEL, isTicketStatus } from "@delivery/shared";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";

interface MyTicket {
  id: string;
  status: string;
  message: string;
  response: string | null;
  created_at: string;
  handled_at: string | null;
}

/** Khách hàng (người gửi hoặc người nhận có tài khoản) gửi và theo dõi ticket hỗ trợ/khiếu nại của đơn. */
export function OrderTickets({ orderId }: { orderId: string }): React.JSX.Element {
  const [items, setItems] = useState<MyTicket[]>([]);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await apiFetch<{ items: MyTicket[] }>(`/api/orders/${encodeURIComponent(orderId)}/tickets`);
      setItems(result.items);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tải được ticket.");
    }
  }, [orderId]);
  useEffect(() => { void load(); }, [load]);

  async function submit(): Promise<void> {
    setError(null);
    setNotice(null);
    if (message.trim().length < TICKET_MESSAGE_MIN_LENGTH) {
      setError(`Vui lòng mô tả vấn đề ít nhất ${TICKET_MESSAGE_MIN_LENGTH} ký tự.`);
      return;
    }
    setSending(true);
    try {
      await apiFetch(`/api/orders/${encodeURIComponent(orderId)}/tickets`, { method: "POST", body: JSON.stringify({ message: message.trim() }) });
      setMessage("");
      setNotice("Đã gửi ticket tới bộ phận điều phối.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không gửi được ticket.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Card>
      <div className="flex items-center gap-3"><LifeBuoy className="text-dt-yellow" size={18} /><div><CardLabel>Hỗ trợ và khiếu nại</CardLabel><p className="mt-1 text-[11px] text-dt-muted">Gửi yêu cầu khi đơn hàng gặp vấn đề. Điều phối viên sẽ phản hồi tại đây.</p></div></div>
      <div className="mt-3 space-y-2">
        <textarea
          value={message}
          maxLength={2000}
          rows={3}
          placeholder="Mô tả vấn đề với đơn hàng này..."
          onChange={(event) => setMessage(event.target.value)}
          className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[12px] text-dt-text focus:border-dt-yellow focus:outline-none"
        />
        <Button onClick={() => void submit()} disabled={sending}>{sending ? "Đang gửi..." : "Gửi ticket"}</Button>
        {error ? <p role="alert" className="text-[11px] text-red-300">{error}</p> : null}
        {notice ? <p className="text-[11px] text-dt-green">{notice}</p> : null}
      </div>
      {items.length > 0 ? <div className="mt-4 space-y-3 border-t border-dt-border pt-3">
        {items.map((ticket) => <div key={ticket.id} className="text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[10px] text-dt-muted">{formatDateTime(ticket.created_at)}</span><span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px]">{isTicketStatus(ticket.status) ? TICKET_STATUS_LABEL[ticket.status] : ticket.status}</span></div>
          <p className="mt-1 whitespace-pre-wrap leading-5">{ticket.message}</p>
          {ticket.response ? <p className="mt-2 rounded-md bg-dt-panel2 p-2 text-[11px] leading-5 text-dt-muted"><strong className="text-dt-text">Phản hồi:</strong> {ticket.response}</p> : null}
        </div>)}
      </div> : null}
    </Card>
  );
}
