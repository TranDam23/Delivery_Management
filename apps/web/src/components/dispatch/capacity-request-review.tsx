// Danh sách yêu cầu thêm lượng đơn của shipper cho Admin và điều phối viên: duyệt hoặc từ chối kèm lý do.

"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { apiFetch } from "@/lib/api-client";
import { CAPACITY_REQUEST_STATUS_LABEL, MIN_CAPACITY_REJECT_NOTE, type CapacityRequestStatus } from "@/lib/capacity-request-rules";
import { formatDateTime } from "@/lib/order-ui";

interface Row {
  id: string; work_date: string; extra_orders: number; reason: string; status: CapacityRequestStatus;
  requested_at: string; reviewed_at: string | null; review_note: string | null;
  shipper: { full_name: string; phone: string | null } | null;
  capacity_today: { base_limit: number; extra_today: number; assigned_today: number } | null;
}

const FILTERS: Array<{ value: string; label: string }> = [
  { value: "PENDING", label: "Chờ duyệt" }, { value: "APPROVED", label: "Đã duyệt" }, { value: "REJECTED", label: "Bị từ chối" }, { value: "", label: "Tất cả" },
];

/** Hiển thị ngày YYYY-MM-DD theo dạng DD/MM/YYYY. */
function viDate(value: string): string { return value.split("-").reverse().join("/"); }

/** Danh sách yêu cầu thêm đơn; từ chối bắt buộc nêu lý do để shipper biết. */
export function CapacityRequestReview(): React.JSX.Element {
  const [status, setStatus] = useState("PENDING");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => apiFetch<Row[]>(`/api/capacity-requests${status ? `?status=${status}` : ""}`)
    .then((data) => { setRows(data); setError(null); })
    .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Không tải được danh sách.")), [status]);

  useEffect(() => { setRows(null); void load(); }, [load]);

  /** Gửi quyết định duyệt hoặc từ chối. */
  async function decide(row: Row, action: "approve" | "reject"): Promise<void> {
    if (action === "reject" && note.trim().length < MIN_CAPACITY_REJECT_NOTE) {
      setError(`Cần nêu lý do từ chối (tối thiểu ${MIN_CAPACITY_REJECT_NOTE} ký tự).`);
      return;
    }
    setBusyId(row.id);
    setError(null);
    try {
      await apiFetch(`/api/capacity-requests/${row.id}`, { method: "PATCH", body: JSON.stringify({ action, note: note.trim() || undefined }) });
      setNotice(action === "approve" ? `Đã duyệt thêm ${row.extra_orders} đơn cho ${row.shipper?.full_name ?? "shipper"}.` : "Đã từ chối yêu cầu.");
      setRejectingId(null);
      setNote("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không xử lý được yêu cầu.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card>
      <CardLabel>Yêu cầu thêm lượng đơn của shipper</CardLabel>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((filter) => (
          <button key={filter.label} type="button" onClick={() => setStatus(filter.value)} className={`rounded-full border px-3 py-1 text-[12px] ${status === filter.value ? "border-dt-yellow text-dt-yellow" : "border-dt-border text-dt-muted"}`}>{filter.label}</button>
        ))}
      </div>
      {notice ? <p className="text-[12px] text-dt-green">{notice}</p> : null}
      {error ? <p role="alert" className="text-[12px] text-red-300">{error}</p> : null}
      {!rows && !error ? <p className="text-[12px] text-dt-muted">Đang tải...</p> : null}
      {rows?.length === 0 ? <p className="text-[12px] text-dt-muted">Không có yêu cầu nào.</p> : null}
      <ul className="divide-y divide-dt-border">
        {rows?.map((row) => (
          <li key={row.id} className="py-3 text-[12px]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-[13px] font-semibold">{row.shipper?.full_name ?? "Shipper"} <span className="font-normal text-dt-muted">{row.shipper?.phone ?? ""}</span></p>
                <p className="mt-0.5">Xin thêm <strong className="text-dt-yellow">{row.extra_orders} đơn</strong> cho ngày {viDate(row.work_date)}</p>
                <p className="mt-0.5 text-dt-muted">Lý do: {row.reason}</p>
                {row.capacity_today ? <p className="mt-0.5 text-dt-muted">Hôm nay: {row.capacity_today.assigned_today}/{row.capacity_today.base_limit + row.capacity_today.extra_today} đơn (giới hạn gốc {row.capacity_today.base_limit})</p> : null}
                <p className="mt-0.5 text-dt-muted">Gửi lúc {formatDateTime(row.requested_at)}</p>
              </div>
              <span className="font-semibold">{CAPACITY_REQUEST_STATUS_LABEL[row.status]}</span>
            </div>
            {row.status !== "PENDING" && row.review_note ? <p className="mt-1 text-dt-muted">Ghi chú xử lý: {row.review_note}</p> : null}
            {row.status === "PENDING" ? (
              rejectingId === row.id ? (
                <div className="mt-2 space-y-2">
                  <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={500} placeholder="Nêu lý do từ chối để shipper biết" className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[13px] text-dt-text placeholder:text-dt-muted focus:border-dt-yellow focus:outline-none" />
                  <div className="flex gap-2">
                    <Button variant="danger" disabled={busyId === row.id} onClick={() => void decide(row, "reject")}>Xác nhận từ chối</Button>
                    <Button variant="secondary" onClick={() => { setRejectingId(null); setNote(""); }}>Quay lại</Button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex gap-2">
                  <Button disabled={busyId === row.id} onClick={() => void decide(row, "approve")}>Duyệt</Button>
                  <Button variant="secondary" disabled={busyId === row.id} onClick={() => { setRejectingId(row.id); setNote(""); setError(null); }}>Từ chối</Button>
                </div>
              )
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
