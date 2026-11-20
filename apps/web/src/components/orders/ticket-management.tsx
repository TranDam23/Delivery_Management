"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  TICKET_STATUS_LABEL,
  TicketStatus,
  isTicketStatus,
  ticketNeedsResponse,
  ticketTransitionsFrom,
  type Paginated,
} from "@delivery/shared";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SelectField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";

interface TicketItem {
  id: string;
  source: "recipient" | "customer";
  status: string;
  message: string;
  response: string | null;
  createdAt: string;
  handledAt: string | null;
  order: { id: string; trackingCode: string } | null;
}

const ACTION_LABEL: Record<TicketStatus, string> = {
  open: "Mở lại",
  in_progress: "Tiếp nhận xử lý",
  resolved: "Đã giải quyết",
  rejected: "Từ chối",
};

const STATUS_TONE: Record<string, string> = {
  open: "bg-dt-yellow/15 text-dt-yellow",
  in_progress: "bg-sky-400/15 text-sky-300",
  resolved: "bg-dt-green/15 text-dt-green",
  rejected: "bg-dt-red/15 text-red-300",
};

/** Danh sách và xử lý ticket khiếu nại dành cho điều phối viên và admin. */
export function TicketManagement({ orderBasePath }: { orderBasePath: string }): React.JSX.Element {
  const [items, setItems] = useState<TicketItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("open");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const requestRef = useRef(0);
  const pageSize = 20;

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    setLoading(true);
    const query = new URLSearchParams({ page: String(page) });
    if (status) query.set("status", status);
    try {
      const result = await apiFetch<Paginated<TicketItem>>(`/api/tickets?${query.toString()}`);
      if (requestId !== requestRef.current) return;
      setItems(result.items);
      setTotal(result.total);
      setError(null);
    } catch (caught) {
      if (requestId === requestRef.current) setError(caught instanceof Error ? caught.message : "Không tải được ticket.");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [page, status]);
  useEffect(() => { void load(); }, [load]);

  async function transition(ticket: TicketItem, target: TicketStatus): Promise<void> {
    setError(null);
    const response = (responses[ticket.id] ?? "").trim();
    if (ticketNeedsResponse(target) && response.length < 5) {
      setError("Cần nhập phản hồi cho người gửi (ít nhất 5 ký tự) trước khi đóng ticket.");
      return;
    }
    setBusyId(ticket.id);
    try {
      await apiFetch(`/api/tickets/${encodeURIComponent(ticket.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: target, ...(response ? { response } : {}) }),
      });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không cập nhật được ticket.");
    } finally {
      setBusyId(null);
    }
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  return <div className="mx-auto max-w-[1100px] px-5 py-6 md:px-8 md:py-8">
    <PageHeader
      heading="Ticket hỗ trợ và khiếu nại"
      subtitle="Tiếp nhận, phản hồi và đóng các yêu cầu của người gửi, người nhận trong phạm vi bạn phụ trách."
      action={<Button variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : undefined} /> Làm mới</Button>}
    />
    <Card className="mt-5">
      <div className="max-w-xs">
        <SelectField label="Trạng thái" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
          <option value="">Tất cả</option>
          {Object.values(TicketStatus).map((code) => <option key={code} value={code}>{TICKET_STATUS_LABEL[code]}</option>)}
        </SelectField>
      </div>
    </Card>
    {error ? <p role="alert" className="mt-4 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
    <div className="mt-4 space-y-3">
      <p className="text-[11px] text-dt-muted">{total} ticket</p>
      {!loading && items.length === 0 ? <Card><p className="text-[12px] text-dt-muted">Không có ticket phù hợp.</p></Card> : null}
      {items.map((ticket) => {
        const actions = isTicketStatus(ticket.status) ? ticketTransitionsFrom(ticket.status) : [];
        return <Card key={ticket.id}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              {ticket.order ? <Link href={`${orderBasePath}/${ticket.order.id}`} className="text-[13px] font-medium text-dt-yellow hover:underline">{ticket.order.trackingCode}</Link> : <span className="text-[13px]">Đơn không xác định</span>}
              <p className="mt-1 text-[10px] text-dt-muted">{formatDateTime(ticket.createdAt)} · {ticket.source === "recipient" ? "Người nhận (xác thực email)" : "Khách hàng có tài khoản"}</p>
            </div>
            <span className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${STATUS_TONE[ticket.status] ?? "bg-white/10"}`}>{isTicketStatus(ticket.status) ? TICKET_STATUS_LABEL[ticket.status] : ticket.status}</span>
          </div>
          <p className="mt-3 whitespace-pre-wrap text-[12px] leading-5">{ticket.message}</p>
          {ticket.response ? <p className="mt-3 rounded-md bg-dt-panel2 p-3 text-[11px] leading-5 text-dt-muted"><strong className="text-dt-text">Phản hồi{ticket.handledAt ? ` (${formatDateTime(ticket.handledAt)})` : ""}:</strong> {ticket.response}</p> : null}
          {actions.length > 0 ? <div className="mt-3 space-y-2">
            <textarea
              value={responses[ticket.id] ?? ""}
              maxLength={2000}
              rows={2}
              placeholder="Phản hồi cho người gửi (bắt buộc khi giải quyết hoặc từ chối)"
              onChange={(event) => setResponses((current) => ({ ...current, [ticket.id]: event.target.value }))}
              className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[12px] text-dt-text focus:border-dt-yellow focus:outline-none"
            />
            <div className="flex flex-wrap gap-2">
              {actions.map((target) => <Button key={target} variant={target === TicketStatus.REJECTED ? "danger" : target === TicketStatus.RESOLVED ? "primary" : "secondary"} className="px-3 py-2 text-[11px]" disabled={busyId === ticket.id} onClick={() => void transition(ticket, target)}>{ACTION_LABEL[target]}</Button>)}
            </div>
          </div> : null}
        </Card>;
      })}
    </div>
    {pages > 1 ? <div className="mt-4 flex items-center justify-end gap-3 text-[11px] text-dt-muted">
      <Button variant="secondary" className="px-3 py-2 text-[11px]" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</Button>
      <span>Trang {page}/{pages}</span>
      <Button variant="secondary" className="px-3 py-2 text-[11px]" disabled={page >= pages} onClick={() => setPage(page + 1)}>Sau</Button>
    </div> : null}
  </div>;
}
