// Màn hình cảnh báo điều phối.

"use client";

import Link from "next/link";
import { ArrowUpRight, RefreshCw, Siren } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { apiFetch } from "@/lib/api-client";
import { ESCALATION_STATUS_LABEL, MIN_ESCALATION_NOTE, type EscalationItem } from "@/lib/dispatch-escalations";
import { formatDateTime } from "@/lib/order-ui";

interface ListPayload { items: EscalationItem[]; total: number; page: number; pageSize: number; limit: number }

const ADMIN_VIEWS = [["red", "Cảnh báo đỏ"], ["watching", "Đang theo dõi"], ["resolved", "Đã đóng"]] as const;
const DISPATCHER_VIEWS = [["active", "Cần xử lý"], ["resolved", "Đã đóng"]] as const;

/**
 * Admin: các đơn bị cảnh báo đỏ (đủ số lần mà chưa giải quyết) và đơn đang theo dõi; Admin đóng hồ sơ kèm cách giải quyết.
 * Điều phối viên: các đơn được cảnh báo trong phạm vi, báo đã xử lý kèm ghi chú.
 */
export function DispatchEscalationPage({ role, orderBasePath }: { role: "admin" | "dispatcher"; orderBasePath: string }): React.JSX.Element {
  const isAdmin = role === "admin";
  const views = isAdmin ? ADMIN_VIEWS : DISPATCHER_VIEWS;
  const [view, setView] = useState<string>(views[0][0]);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [target, setTarget] = useState<EscalationItem | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      setData(await apiFetch<ListPayload>(`/api/dispatch-escalations?view=${view}&page=${page}`));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tải được danh sách cảnh báo");
    } finally {
      setLoading(false);
    }
  }, [view, page]);
  useEffect(() => { void load(); }, [load]);

  /** Mở. */
  function open(item: EscalationItem): void {
    setTarget(item);
    setNote("");
    setModalError(null);
  }

  /** Kiểm tra và gửi biểu mẫu. */
  async function submit(): Promise<void> {
    if (!target) return;
    if (note.trim().length < MIN_ESCALATION_NOTE) { setModalError(`Ghi chú tối thiểu ${MIN_ESCALATION_NOTE} ký tự.`); return; }
    setSaving(true);
    setModalError(null);
    try {
      await apiFetch(`/api/dispatch-escalations/${target.id}`, { method: "PATCH", body: JSON.stringify({ action: isAdmin ? "resolve" : "report", note: note.trim() }) });
      setNotice(isAdmin ? `Đã đóng cảnh báo của đơn ${target.trackingCode}.` : `Đã báo Admin: đơn ${target.trackingCode} đã được xử lý.`);
      setTarget(null);
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Không lưu được");
    } finally {
      setSaving(false);
    }
  }

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)));
  const limit = data?.limit ?? 3;

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-6 md:px-8 md:py-8">
      <PageHeader
        heading={isAdmin ? "Cảnh báo đỏ" : "Yêu cầu xử lý"}
        subtitle={isAdmin
          ? `Đơn đã bị cảnh báo đủ ${limit} lần mà điều phối viên chưa giải quyết. Admin xử lý trực tiếp và đóng cảnh báo.`
          : "Đơn được Admin cảnh báo cần bạn giải quyết. Xử lý xong hãy báo lại kèm ghi chú."}
        action={<Button variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : undefined} /> Làm mới</Button>}
      />
      <div className="mt-5 flex flex-wrap gap-2">
        {views.map(([value, label]) => (
          <button key={value} type="button" onClick={() => { setView(value); setPage(1); }} className={`rounded-full px-3 py-1.5 text-xs ${view === value ? "bg-dt-yellow text-dt-bg" : "bg-dt-panel2 text-dt-muted hover:text-dt-text"}`}>{label}</button>
        ))}
      </div>
      {error ? <p role="alert" className="mt-4 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
      {notice ? <p role="status" className="mt-4 rounded-dt border border-dt-green/30 bg-dt-green/10 px-4 py-3 text-[12px] text-dt-green">{notice}</p> : null}

      <div className="mt-4 space-y-3">
        {!loading && (data?.items.length ?? 0) === 0 ? <p className="text-sm text-dt-muted">Không có đơn nào.</p> : null}
        {data?.items.map((item) => (
          <Card key={item.id} className={item.status === "red" ? "border-dt-red/60 bg-dt-red/10" : undefined}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <Link href={`${orderBasePath}/${item.orderId}`} className="inline-flex items-center gap-1 text-[14px] font-semibold text-dt-yellow hover:underline">{item.trackingCode}<ArrowUpRight size={13} /></Link>
                <p className="mt-1 text-[11px] text-dt-muted">Trạng thái đơn: {item.orderStatusName} · cảnh báo đầu {formatDateTime(item.firstWarnedAt)} · gần nhất {formatDateTime(item.lastWarnedAt)}</p>
              </div>
              <div className="flex flex-col items-end gap-1">
                <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${item.status === "red" ? "border-dt-red/50 bg-dt-red/20 text-red-200" : item.status === "resolved" ? "border-dt-green/40 bg-dt-green/10 text-dt-green" : "border-dt-yellow/40 bg-dt-yellow/10 text-dt-yellow"}`}>
                  {item.status === "red" ? <Siren size={12} /> : null}{ESCALATION_STATUS_LABEL[item.status]}
                </span>
                <span className="text-[11px] text-dt-muted">Đã cảnh báo {item.warnCount} lần</span>
              </div>
            </div>
            {item.reportedAt ? <p className="mt-2 text-[12px]"><span className="text-dt-muted">{item.reportedByName ?? "Điều phối viên"} báo đã xử lý lúc {formatDateTime(item.reportedAt)}:</span> {item.reportNote}</p> : null}
            {item.resolvedAt ? <p className="mt-2 text-[12px]"><span className="text-dt-muted">{item.autoResolved ? "Hệ thống" : item.resolvedByName ?? "Admin"} đóng lúc {formatDateTime(item.resolvedAt)}:</span> {item.resolveNote}</p> : null}
            {item.status !== "resolved" ? (
              <div className="mt-3">
                <Button variant={item.status === "red" ? "primary" : "secondary"} onClick={() => open(item)}>{isAdmin ? "Đóng cảnh báo" : "Báo đã xử lý"}</Button>
              </div>
            ) : null}
          </Card>
        ))}
      </div>
      {pages > 1 ? <div className="mt-4 flex items-center justify-end gap-3 text-[11px] text-dt-muted">
        <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</Button>
        <span>Trang {page}/{pages}</span>
        <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Sau</Button>
      </div> : null}

      {target ? (
        <Modal
          title={isAdmin ? `Đóng cảnh báo · ${target.trackingCode}` : `Báo đã xử lý · ${target.trackingCode}`}
          description={isAdmin ? "Ghi cách đã giải quyết đơn. Lịch sử cảnh báo vẫn được lưu." : "Ghi rõ bạn đã làm gì. Số lần cảnh báo không bị xóa; nếu đơn vẫn chưa ổn Admin có thể cảnh báo tiếp."}
          onClose={() => setTarget(null)}
          footer={<><Button variant="secondary" onClick={() => setTarget(null)} disabled={saving}>Hủy</Button><Button onClick={() => void submit()} disabled={saving}>{saving ? "Đang lưu..." : "Xác nhận"}</Button></>}
        >
          <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={4} maxLength={1000} autoFocus placeholder="Ví dụ: đã phân công lại shipper, hẹn giao lại 14h ngày mai..." className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[13px] text-dt-text focus:border-dt-yellow focus:outline-none" />
          {modalError ? <p role="alert" className="mt-2 text-[12px] text-red-300">{modalError}</p> : null}
        </Modal>
      ) : null}
    </div>
  );
}
