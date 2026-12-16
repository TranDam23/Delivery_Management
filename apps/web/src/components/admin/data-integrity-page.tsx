// Màn hình toàn vẹn dữ liệu.

"use client";

import { CheckCircle2, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { CorrectionManager } from "@/components/corrections/correction-manager";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiFetch } from "@/lib/api-client";
import { INCIDENT_STATUS_LABEL, type IncidentItem } from "@/lib/data-corrections";
import { formatDateTime } from "@/lib/order-ui";

type Tab = "incidents" | "corrections" | "log";

interface IncidentsPayload { items: IncidentItem[]; total: number; page: number; pageSize: number }
interface LogEntry {
  seq: number; table_name: string; row_id: string; operation: string; changed_columns: string[];
  old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null; source: string; db_user: string; created_at: string;
}
interface LogPayload { chain: { ok: boolean; checked: number; brokenSeq: number | null }; items: LogEntry[]; total: number; page: number; pageSize: number }

const FINDING_LABEL: Record<string, string> = {
  SNAPSHOT_HASH_MISMATCH: "Bản chụp không khớp hash đã ghi",
  DATA_CHANGED: "Dữ liệu khác với bản đã neo",
  SOURCE_MISSING: "Dữ liệu nguồn bị xóa",
  CHAIN_EVENT_MISSING: "Thiếu sự kiện trên blockchain",
  CHAIN_HASH_MISMATCH: "Hash khác với blockchain",
  CHAIN_TYPE_MISMATCH: "Loại sự kiện khác với blockchain",
  CHAIN_EXTRA_EVENT: "Blockchain có sự kiện database không còn",
  STATUS_MISMATCH: "Trạng thái mâu thuẫn với các mốc đã neo",
};
const INCIDENT_FILTERS = [["unresolved", "Chưa ghi nhận"], ["open", "Đang tồn tại"], ["reverted", "Đã hoàn tác"], ["acknowledged", "Đã ghi nhận"], ["all", "Tất cả"]] as const;
const SOURCE_LABEL: Record<string, string> = { APP: "Qua ứng dụng", CORRECTION: "Điều chỉnh có duyệt" };

/** Hiển thị. */
function show(value: unknown): string {
  if (value === null || value === undefined) return "(trống)";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** Tab sự cố toàn vẹn. */
function IncidentsTab(): React.JSX.Element {
  const [filter, setFilter] = useState<string>("unresolved");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<IncidentsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Tải dữ liệu của màn hình từ API. */
  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      setData(await apiFetch<IncidentsPayload>(`/api/admin/integrity/incidents?status=${filter}&page=${page}`));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tải được sổ sự cố");
    } finally {
      setLoading(false);
    }
  }, [filter, page]);
  useEffect(() => { void load(); }, [load]);
  // Chương trình nghe thay đổi ghi sự cố bất cứ lúc nào nên trang tự tải lại, không cần bấm Làm mới.
  useEffect(() => {
    /** Hẹn giờ trì hoãn, tránh gọi liên tục. */
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void apiFetch<IncidentsPayload>(`/api/admin/integrity/incidents?status=${filter}&page=${page}`).then(setData).catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [filter, page]);

  /** Đánh dấu đã tiếp nhận. */
  async function acknowledge(item: IncidentItem): Promise<void> {
    const note = window.prompt(`Ghi nhận nguyên nhân và cách xử lý sự cố của đơn ${item.trackingCode} (tối thiểu 10 ký tự). Sự cố vẫn được lưu trong sổ:`, "");
    if (!note?.trim()) return;
    setBusyId(item.id);
    setError(null);
    try {
      await apiFetch(`/api/admin/integrity/incidents/${item.id}`, { method: "PATCH", body: JSON.stringify({ note: note.trim() }) });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không ghi nhận được sự cố");
    } finally {
      setBusyId(null);
    }
  }

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)));
  return (
    <div className="space-y-4">
      <p className="text-xs leading-5 text-dt-muted">Mỗi lần phát hiện dữ liệu khác với bản đã neo trên Blockchain đều được ghi vào sổ này vĩnh viễn. Nếu ai đó sửa dữ liệu rồi sửa lại như cũ, sự cố chuyển sang &quot;đã hoàn tác&quot; nhưng vẫn còn trong sổ và cảnh báo vẫn mở cho tới khi Admin ghi nhận nguyên nhân.</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {INCIDENT_FILTERS.map(([value, label]) => (
            <button key={value} type="button" onClick={() => { setFilter(value); setPage(1); }} className={`rounded-full px-3 py-1.5 text-xs ${filter === value ? "bg-dt-yellow text-dt-bg" : "bg-dt-panel2 text-dt-muted hover:text-dt-text"}`}>{label}</button>
          ))}
        </div>
        <Button variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : undefined} /> Làm mới</Button>
      </div>
      {error ? <p role="alert" className="rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
      {!loading && (data?.items.length ?? 0) === 0 ? <p className="text-sm text-dt-muted">Không có sự cố nào.</p> : null}
      {data?.items.map((item) => (
        <Card key={item.id}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="font-mono text-[13px] font-semibold text-dt-yellow">{item.trackingCode}</p>
              <p className="text-xs text-dt-muted">{FINDING_LABEL[item.findingCode] ?? item.findingCode}{item.eventType ? ` · ${item.eventType}` : ""}</p>
            </div>
            <span className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${item.status === "open" ? "bg-dt-red/10 text-red-300" : item.status === "reverted" ? "bg-dt-yellow/10 text-dt-yellow" : "bg-dt-green/10 text-dt-green"}`}>{INCIDENT_STATUS_LABEL[item.status]}</span>
          </div>
          <p className="mt-2 text-[12px]">{item.message}</p>
          {item.diffs.length > 0 ? (
            <ul className="mt-2 space-y-1 text-[11px] text-dt-muted">
              {item.diffs.slice(0, 6).map((diff, index) => <li key={`${diff.field}-${index}`}>{diff.field}: <span className="text-dt-text">{show(diff.snapshot)}</span> → <strong className="text-dt-text">{show(diff.current)}</strong></li>)}
            </ul>
          ) : null}
          <p className="mt-2 text-[11px] text-dt-muted">
            Phát hiện lần đầu {formatDateTime(item.firstDetectedAt)} · gần nhất {formatDateTime(item.lastDetectedAt)}
            {item.recurrence > 1 ? ` · tái diễn ${item.recurrence} lần` : ""}
            {item.revertedAt ? ` · dữ liệu được sửa lại như cũ lúc ${formatDateTime(item.revertedAt)}` : ""}
          </p>
          {item.status === "reverted" ? <p className="mt-2 rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">Dữ liệu đã được sửa lại như cũ nhưng việc can thiệp vẫn cần được làm rõ. Cảnh báo còn mở cho tới khi Admin ghi nhận nguyên nhân.</p> : null}
          {item.acknowledgedAt ? <p className="mt-1 text-[11px] text-dt-muted">Ghi nhận bởi {item.acknowledgedByName ?? "—"} lúc {formatDateTime(item.acknowledgedAt)}: {item.acknowledgeNote}</p> : null}
          {item.status !== "acknowledged" ? <div className="mt-3"><Button variant="secondary" disabled={busyId === item.id} onClick={() => void acknowledge(item)}>Ghi nhận nguyên nhân</Button></div> : null}
        </Card>
      ))}
      {pages > 1 ? <div className="flex items-center justify-end gap-3 text-[11px] text-dt-muted">
        <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</Button>
        <span>Trang {page}/{pages}</span>
        <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Sau</Button>
      </div> : null}
    </div>
  );
}

/** Tab nhật ký thay đổi dữ liệu. */
function ChangeLogTab(): React.JSX.Element {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<LogPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      setData(await apiFetch<LogPayload>(`/api/admin/integrity/change-log?page=${page}`));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tải được nhật ký thay đổi");
    } finally {
      setLoading(false);
    }
  }, [page]);
  useEffect(() => { void load(); }, [load]);

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)));
  return (
    <div className="space-y-4">
      <p className="text-xs leading-5 text-dt-muted">Nhật ký này tự ghi mọi thay đổi trên các cột được bảo vệ (trạng thái đơn, tiền, sự kiện giao nhận, sự kiện kho, bản ghi Blockchain). Nhật ký chỉ thêm, mỗi dòng nối băm SHA-256 với dòng trước nên sửa hay xóa một dòng sẽ làm đứt xích.</p>
      {data ? (
        <p role="status" className={`flex items-start gap-2 rounded-dt border px-4 py-3 text-[12px] ${data.chain.ok ? "border-dt-green/30 bg-dt-green/10 text-dt-green" : "border-dt-red/40 bg-dt-red/10 text-red-200"}`}>
          {data.chain.ok ? <CheckCircle2 size={15} className="mt-0.5 shrink-0" /> : <XCircle size={15} className="mt-0.5 shrink-0" />}
          {data.chain.ok ? `Xích băm hợp lệ: đã kiểm ${data.chain.checked} dòng, không có dấu hiệu bị sửa hoặc xóa.` : `Xích băm bị đứt tại dòng số ${data.chain.brokenSeq}: nhật ký có thể đã bị can thiệp. Cần điều tra ngay.`}
        </p>
      ) : null}
      {error ? <p role="alert" className="rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
      <div className="flex justify-end"><Button variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : undefined} /> Làm mới</Button></div>
      <div className="overflow-x-auto rounded-dt border border-dt-border bg-dt-panel">
        <table className="w-full min-w-[820px] text-left text-[11px]">
          <thead className="border-b border-dt-border text-[10px] uppercase tracking-wide text-dt-muted"><tr><th className="p-3">#</th><th className="p-3">Thời gian</th><th className="p-3">Bảng</th><th className="p-3">Thao tác</th><th className="p-3">Cột thay đổi</th><th className="p-3">Giá trị cũ → mới</th><th className="p-3">Nguồn</th></tr></thead>
          <tbody>
            {data?.items.map((entry) => (
              <tr key={entry.seq} className="border-b border-dt-border/60 align-top last:border-0">
                <td className="p-3">{entry.seq}</td>
                <td className="p-3">{formatDateTime(entry.created_at)}</td>
                <td className="p-3">{entry.table_name}</td>
                <td className="p-3">{entry.operation}</td>
                <td className="p-3">{entry.changed_columns.join(", ")}</td>
                <td className="max-w-[320px] break-words p-3 text-dt-muted">{show(entry.old_data)} → {show(entry.new_data)}</td>
                <td className="p-3">{SOURCE_LABEL[entry.source] ?? entry.source}</td>
              </tr>
            ))}
            {!loading && (data?.items.length ?? 0) === 0 ? <tr><td colSpan={7} className="p-5 text-center text-dt-muted">Chưa có thay đổi nào được ghi.</td></tr> : null}
          </tbody>
        </table>
      </div>
      {pages > 1 ? <div className="flex items-center justify-end gap-3 text-[11px] text-dt-muted">
        <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</Button>
        <span>Trang {page}/{pages}</span>
        <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Sau</Button>
      </div> : null}
    </div>
  );
}

/** Admin: sổ sự cố toàn vẹn dữ liệu, điều chỉnh dữ liệu có lý do và nhật ký thay đổi có xích băm. */
export function DataIntegrityPage(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>("incidents");
  const tabs: Array<[Tab, string]> = [["incidents", "Sự cố toàn vẹn"], ["corrections", "Điều chỉnh dữ liệu"], ["log", "Nhật ký thay đổi"]];
  return (
    <div className="mx-auto max-w-[1100px] px-5 py-6 md:px-8 md:py-8">
      <PageHeader heading="Toàn vẹn dữ liệu" subtitle="Phát hiện, ghi vết và kiểm soát mọi thay đổi dữ liệu đã được neo lên Blockchain." action={<ShieldAlert className="text-dt-yellow" size={22} />} />
      <div className="mt-5 flex flex-wrap gap-2" role="tablist">
        {tabs.map(([value, label]) => (
          <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)} className={`rounded-md border px-4 py-2 text-xs ${tab === value ? "border-dt-yellow text-dt-yellow" : "border-dt-border text-dt-muted hover:text-dt-text"}`}>{label}</button>
        ))}
      </div>
      <div className="mt-5">
        {tab === "incidents" ? <IncidentsTab /> : tab === "corrections" ? <CorrectionManager canReview /> : <ChangeLogTab />}
      </div>
    </div>
  );
}
