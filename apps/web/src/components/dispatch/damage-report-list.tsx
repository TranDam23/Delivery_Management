// Danh sách báo cáo hàng hư hỏng cho Admin và điều phối viên: hoàn hàng về người gửi và kết luận trách nhiệm.

"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { apiFetch } from "@/lib/api-client";
import {
  DAMAGE_STAGE_LABEL, FAULT_STATUS_LABEL, MIN_FAULT_NOTE, RESPONSIBLE_ROLE_LABEL,
  type DamageStage, type FaultStatus, type ResponsibleRole,
} from "@/lib/damage-rules";
import { formatDateTime } from "@/lib/order-ui";

interface Row {
  id: string; order_id: string; stage: DamageStage; reported_at: string; description: string; image_urls: string[];
  responsible_user_id: string | null; responsible_role: ResponsibleRole | null; responsible_note: string | null;
  return_approved_at: string | null; fault_status: FaultStatus; fault_note: string | null; return_request_id: string | null;
  orders: { tracking_code: string } | null;
  responsible: { full_name: string; phone: string | null } | null;
  reporter: { full_name: string } | null;
}

const FILTERS: Array<{ value: string; label: string }> = [
  { value: "PENDING", label: "Chờ kết luận" }, { value: "CONFIRMED", label: "Đã xác nhận lỗi" }, { value: "CLEARED", label: "Đã miễn trách" }, { value: "", label: "Tất cả" },
];

const FAULT_TONE: Record<FaultStatus, string> = { PENDING: "text-dt-yellow", CONFIRMED: "text-red-300", CLEARED: "text-dt-green" };

/** Danh sách hư hỏng; bấm mã đơn để xem chi tiết. */
export function DamageReportList({ orderBasePath }: { orderBasePath: string }): React.JSX.Element {
  const [filter, setFilter] = useState("PENDING");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [concludingId, setConcludingId] = useState<string | null>(null);
  const [fault, setFault] = useState<"CONFIRMED" | "CLEARED">("CONFIRMED");
  const [note, setNote] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => apiFetch<Row[]>(`/api/damage-reports${filter ? `?fault_status=${filter}` : ""}`)
    .then((data) => { setRows(data); setError(null); })
    .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Không tải được danh sách.")), [filter]);

  useEffect(() => { setRows(null); void load(); }, [load]);

  /** Hoàn đơn về người gửi (hàng đang nằm ở kho); phí hoàn được miễn cho người gửi. */
  async function returnToSender(row: Row): Promise<void> {
    setBusyId(row.id);
    setError(null);
    try {
      await apiFetch("/api/shipment-exceptions", {
        method: "POST",
        body: JSON.stringify({ type: "MANUAL_RETURN", order_id: row.order_id, reason: `Hàng hư hỏng: ${row.description}`.slice(0, 500), damage_report_id: row.id }),
      });
      setNotice(`Đã lập tuyến hoàn đơn ${row.orders?.tracking_code ?? ""} về người gửi, người gửi không mất phí hoàn.`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không hoàn được đơn.");
    } finally {
      setBusyId(null);
    }
  }

  /** Lưu kết luận trách nhiệm. */
  async function conclude(row: Row): Promise<void> {
    if (note.trim().length < MIN_FAULT_NOTE) { setError(`Cần ghi chú kết luận (tối thiểu ${MIN_FAULT_NOTE} ký tự).`); return; }
    setBusyId(row.id);
    setError(null);
    try {
      await apiFetch(`/api/damage-reports/${row.id}`, { method: "PATCH", body: JSON.stringify({ fault, note: note.trim() }) });
      setNotice(fault === "CONFIRMED" ? "Đã xác nhận lỗi và báo cho người chịu trách nhiệm." : "Đã miễn trách cho người được ghi nhận.");
      setConcludingId(null);
      setNote("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không lưu được kết luận.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card>
      <CardLabel>Báo cáo hàng hư hỏng</CardLabel>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <button key={item.label} type="button" onClick={() => setFilter(item.value)} className={`rounded-full border px-3 py-1 text-[12px] ${filter === item.value ? "border-dt-yellow text-dt-yellow" : "border-dt-border text-dt-muted"}`}>{item.label}</button>
        ))}
      </div>
      {notice ? <p className="text-[12px] text-dt-green">{notice}</p> : null}
      {error ? <p role="alert" className="text-[12px] text-red-300">{error}</p> : null}
      {!rows && !error ? <p className="text-[12px] text-dt-muted">Đang tải...</p> : null}
      {rows?.length === 0 ? <p className="text-[12px] text-dt-muted">Không có báo cáo nào.</p> : null}
      <ul className="divide-y divide-dt-border">
        {rows?.map((row) => (
          <li key={row.id} className="py-3 text-[12px]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <Link className="text-[13px] font-semibold text-dt-yellow" href={`${orderBasePath}/${row.order_id}`}>{row.orders?.tracking_code ?? row.order_id}</Link>
                <p className="mt-0.5">{DAMAGE_STAGE_LABEL[row.stage]} · {formatDateTime(row.reported_at)}{row.reporter ? ` · báo bởi ${row.reporter.full_name}` : ""}</p>
                <p className="mt-0.5 text-dt-muted">Mô tả: {row.description}</p>
                <p className="mt-1">
                  Chịu trách nhiệm:{" "}
                  {row.responsible
                    ? <strong>{row.responsible.full_name}{row.responsible_role ? ` (${RESPONSIBLE_ROLE_LABEL[row.responsible_role]})` : ""}{row.responsible.phone ? ` · ${row.responsible.phone}` : ""}</strong>
                    : <strong className="text-dt-yellow">Chưa xác định, cần xem xét</strong>}
                </p>
                {row.responsible_note ? <p className="text-dt-muted">{row.responsible_note}</p> : null}
                {row.image_urls.length > 0 ? (
                  <p className="mt-1 flex flex-wrap gap-2">
                    {row.image_urls.map((url, index) => <a key={url} href={url} target="_blank" rel="noreferrer" className="text-sky-300 underline">Ảnh {index + 1}</a>)}
                  </p>
                ) : null}
                <p className="mt-1 text-dt-muted">{row.return_approved_at ? `Đã duyệt hoàn về người gửi lúc ${formatDateTime(row.return_approved_at)}` : "Chưa quyết định hoàn về người gửi"}</p>
              </div>
              <span className={`font-semibold ${FAULT_TONE[row.fault_status]}`}>{FAULT_STATUS_LABEL[row.fault_status]}</span>
            </div>
            {row.fault_status !== "PENDING" && row.fault_note ? <p className="mt-1 text-dt-muted">Kết luận: {row.fault_note}</p> : null}

            {row.fault_status === "PENDING" ? (
              concludingId === row.id ? (
                <div className="mt-2 space-y-2">
                  <div className="flex gap-2">
                    {(["CONFIRMED", "CLEARED"] as const).map((value) => (
                      <button key={value} type="button" onClick={() => setFault(value)} className={`rounded-full border px-3 py-1 ${fault === value ? "border-dt-yellow text-dt-yellow" : "border-dt-border text-dt-muted"}`}>{value === "CONFIRMED" ? "Xác nhận lỗi" : "Miễn trách"}</button>
                    ))}
                  </div>
                  <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} placeholder="Ghi chú kết luận (bắt buộc)" className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[13px] text-dt-text placeholder:text-dt-muted focus:border-dt-yellow focus:outline-none" />
                  <div className="flex gap-2">
                    <Button disabled={busyId === row.id} onClick={() => void conclude(row)}>Lưu kết luận</Button>
                    <Button variant="secondary" onClick={() => { setConcludingId(null); setNote(""); }}>Quay lại</Button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  {!row.return_approved_at && row.stage !== "RECEIVER_REPORT" ? <Button disabled={busyId === row.id} onClick={() => void returnToSender(row)}>Hoàn về người gửi</Button> : null}
                  {row.stage === "RECEIVER_REPORT" && !row.return_approved_at ? <Link href={`${orderBasePath}/${row.order_id}`} className="self-center text-dt-yellow underline">Duyệt trong yêu cầu trả hàng của đơn</Link> : null}
                  <Button variant="secondary" disabled={busyId === row.id} onClick={() => { setConcludingId(row.id); setNote(""); setFault("CONFIRMED"); setError(null); }}>Kết luận trách nhiệm</Button>
                </div>
              )
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
