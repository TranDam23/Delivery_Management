// Thẻ hạn mức đơn trong ngày của shipper và form xin thêm đơn.

"use client";

import { Gauge } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import {
  CAPACITY_REQUEST_STATUS_LABEL, MAX_ADVANCE_DAYS, MAX_EXTRA_ORDERS, MIN_CAPACITY_REASON, vietnamDateString,
  type CapacityRequestStatus,
} from "@/lib/capacity-request-rules";
import { formatDateTime } from "@/lib/order-ui";
import { BottomSheet } from "./bottom-sheet";

interface MyCapacity { base_limit: number; extra_today: number; daily_limit: number; assigned_today: number }
interface MyRequest {
  id: string; work_date: string; extra_orders: number; reason: string; status: CapacityRequestStatus;
  requested_at: string; reviewed_at: string | null; review_note: string | null; reviewer: { full_name: string } | null;
}

const STATUS_TONE: Record<CapacityRequestStatus, string> = {
  PENDING: "text-dt-yellow", APPROVED: "text-dt-green", REJECTED: "text-red-300", CANCELLED: "text-dt-muted",
};

/** Cộng ngày vào YYYY-MM-DD để đặt giới hạn cho ô chọn ngày. */
function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Hiện hạn mức hôm nay; shipper xin thêm đơn kèm lý do và theo dõi kết quả duyệt. */
export function CapacityRequestCard(): React.JSX.Element {
  const [capacity, setCapacity] = useState<MyCapacity | null>(null);
  const [requests, setRequests] = useState<MyRequest[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [extra, setExtra] = useState("5");
  const [workDate, setWorkDate] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(() => apiFetch<{ capacity: MyCapacity | null; requests: MyRequest[] }>("/api/capacity-requests")
    .then((data) => { setCapacity(data.capacity); setRequests(data.requests); setLoadError(null); })
    .catch((caught: unknown) => setLoadError(caught instanceof Error ? caught.message : "Không tải được hạn mức.")), []);

  useEffect(() => { void load(); }, [load]);

  /** Mở form với ngày mặc định là hôm nay. */
  function openForm(): void {
    setWorkDate(vietnamDateString());
    setFormError(null);
    setOpen(true);
  }

  /** Gửi yêu cầu. */
  async function submit(): Promise<void> {
    const count = Number(extra);
    if (!Number.isInteger(count) || count < 1 || count > MAX_EXTRA_ORDERS) { setFormError(`Số đơn xin thêm từ 1 đến ${MAX_EXTRA_ORDERS}.`); return; }
    if (reason.trim().length < MIN_CAPACITY_REASON) { setFormError(`Nêu lý do ít nhất ${MIN_CAPACITY_REASON} ký tự.`); return; }
    setBusy(true);
    setFormError(null);
    try {
      await apiFetch("/api/capacity-requests", { method: "POST", body: JSON.stringify({ extra_orders: count, work_date: workDate, reason: reason.trim() }) });
      setOpen(false);
      setReason("");
      setNotice("Đã gửi yêu cầu. Điều phối viên sẽ duyệt và báo lại cho bạn.");
      await load();
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Không gửi được yêu cầu.");
    } finally {
      setBusy(false);
    }
  }

  /** Hủy yêu cầu đang chờ. */
  async function cancel(id: string): Promise<void> {
    try {
      await apiFetch(`/api/capacity-requests/${id}`, { method: "PATCH", body: JSON.stringify({ action: "cancel" }) });
      setNotice("Đã hủy yêu cầu.");
      await load();
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : "Không hủy được yêu cầu.");
    }
  }

  const today = vietnamDateString();
  const hasPending = requests.some((item) => item.status === "PENDING" && item.work_date === workDate);

  return (
    <section className="mt-4 rounded-dt border border-dt-border bg-dt-panel p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-dt-muted"><Gauge size={15} className="text-dt-yellow" /> Lượng đơn hôm nay</div>
        <button type="button" onClick={openForm} className="min-h-9 rounded-dt border border-dt-yellow/60 px-3 text-[12px] font-semibold text-dt-yellow">Xin thêm đơn</button>
      </div>
      {capacity ? (
        <p className="mt-2 text-[22px] font-semibold">
          {capacity.assigned_today}<span className="text-dt-muted">/{capacity.daily_limit}</span>
          <span className="ml-2 text-[12px] font-normal text-dt-muted">đơn{capacity.extra_today > 0 ? ` (gồm ${capacity.extra_today} đơn được duyệt thêm)` : ""}</span>
        </p>
      ) : null}
      {notice ? <p className="mt-2 text-[12px] text-dt-green">{notice}</p> : null}
      {loadError ? <p role="alert" className="mt-2 text-[12px] text-red-300">{loadError}</p> : null}

      {requests.length > 0 ? (
        <ul className="mt-3 divide-y divide-dt-border border-t border-dt-border text-[12px]">
          {requests.slice(0, 5).map((item) => (
            <li key={item.id} className="py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span>+{item.extra_orders} đơn · ngày {item.work_date.split("-").reverse().join("/")}</span>
                <span className={`font-semibold ${STATUS_TONE[item.status]}`}>{CAPACITY_REQUEST_STATUS_LABEL[item.status]}</span>
              </div>
              <p className="mt-1 text-dt-muted">{formatDateTime(item.requested_at)} · {item.reason}</p>
              {item.status === "REJECTED" && item.review_note ? <p className="mt-1 text-red-200">Lý do từ chối: {item.review_note}</p> : null}
              {item.status === "APPROVED" && item.review_note ? <p className="mt-1 text-dt-muted">Ghi chú: {item.review_note}</p> : null}
              {item.status === "PENDING" ? <button type="button" onClick={() => void cancel(item.id)} className="mt-1.5 text-[12px] text-dt-muted underline">Hủy yêu cầu</button> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {open ? (
        <BottomSheet
          open
          title="Xin thêm lượng đơn"
          onClose={() => setOpen(false)}
          footer={(
            <button type="button" disabled={busy || hasPending} onClick={() => void submit()} className="flex min-h-12 w-full items-center justify-center rounded-dt bg-dt-yellow text-[15px] font-semibold text-dt-bg disabled:opacity-50">
              {busy ? "Đang gửi..." : hasPending ? "Đã có yêu cầu chờ duyệt cho ngày này" : "Gửi yêu cầu"}
            </button>
          )}
        >
          <div className="space-y-4">
            <label className="block">
              <span className="mb-2 block text-[12px] font-medium">Số đơn muốn nhận thêm <span className="text-dt-yellow">*</span></span>
              <input type="number" min={1} max={MAX_EXTRA_ORDERS} value={extra} onChange={(event) => setExtra(event.target.value)} className="h-11 w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 text-[14px] text-dt-text focus:border-dt-yellow focus:outline-none" />
            </label>
            <label className="block">
              <span className="mb-2 block text-[12px] font-medium">Ngày áp dụng <span className="text-dt-yellow">*</span></span>
              <input type="date" min={today} max={shiftDate(today, MAX_ADVANCE_DAYS)} value={workDate} onChange={(event) => setWorkDate(event.target.value)} className="h-11 w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 text-[14px] text-dt-text focus:border-dt-yellow focus:outline-none" />
            </label>
            <label className="block">
              <span className="mb-2 block text-[12px] font-medium">Lý do <span className="text-dt-yellow">*</span></span>
              <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={500} placeholder="Ví dụ: Còn trống lịch chiều nay, khu vực giao gần nhau" className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[14px] text-dt-text placeholder:text-dt-muted focus:border-dt-yellow focus:outline-none" />
            </label>
            {formError ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[13px] text-red-200">{formError}</p> : null}
          </div>
        </BottomSheet>
      ) : null}
    </section>
  );
}
