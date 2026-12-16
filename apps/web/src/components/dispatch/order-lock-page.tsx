// Màn hình đơn quá hạn bị khóa.

"use client";

import Link from "next/link";
import { ArrowUpRight, Lock, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";

interface LockItem {
  id: string; orderId: string; trackingCode: string; orderStatusName: string; dueAt: string; detectedAt: string;
  noticeStatus: "pending" | "sent" | "no_email" | "failed"; noticeAttempts: number; noticeSentAt: string | null; noticeRecipients: string | null;
  lockDueAt: string | null; lockedAt: string | null; lockEmailStatus: string | null;
  unlockedAt: string | null; unlockedByName: string | null; unlockNote: string | null; newDueAt: string | null; closedAt: string | null;
}
interface Payload { items: LockItem[]; total: number; page: number; pageSize: number; mailConfigured: boolean }

const VIEWS = [["locked", "Đang khóa"], ["waiting", "Quá hạn, chờ khóa"], ["history", "Lịch sử"]] as const;
const NOTICE_LABEL: Record<LockItem["noticeStatus"], string> = {
  pending: "Chờ gửi email", sent: "Đã gửi email", no_email: "Đơn không có email", failed: "Gửi email lỗi, sẽ thử lại",
};

/** Hạn giao mới mặc định. */
function defaultNewDeadline(): string {
  const date = new Date(Date.now() + 48 * 60 * 60 * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Đơn quá hạn giao: đang khóa, chờ khóa và lịch sử. Admin mở khóa kèm hạn giao mới; điều phối viên chỉ xem. */
export function OrderLockPage({ canUnlock, orderBasePath }: { canUnlock: boolean; orderBasePath: string }): React.JSX.Element {
  const [view, setView] = useState<string>("locked");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [target, setTarget] = useState<LockItem | null>(null);
  const [newDue, setNewDue] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      setData(await apiFetch<Payload>(`/api/order-locks?view=${view}&page=${page}`));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tải được danh sách đơn quá hạn");
    } finally {
      setLoading(false);
    }
  }, [view, page]);
  useEffect(() => { void load(); }, [load]);

  /** Mở hộp thoại mở khóa. */
  function openUnlock(item: LockItem): void {
    setTarget(item);
    setNewDue(defaultNewDeadline());
    setNote("");
    setModalError(null);
  }

  /** Mở khóa đơn. */
  async function unlock(): Promise<void> {
    if (!target) return;
    if (!newDue || Date.parse(newDue) <= Date.now()) { setModalError("Hạn giao mới phải ở tương lai."); return; }
    if (note.trim().length < 10) { setModalError("Lý do mở khóa tối thiểu 10 ký tự."); return; }
    setSaving(true);
    setModalError(null);
    try {
      await apiFetch(`/api/order-locks/${target.orderId}/unlock`, { method: "POST", body: JSON.stringify({ newDueAt: new Date(newDue).toISOString(), note: note.trim() }) });
      setNotice(`Đã mở khóa đơn ${target.trackingCode}. Hạn giao mới: ${formatDateTime(new Date(newDue).toISOString())}.`);
      setTarget(null);
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Không mở khóa được");
    } finally {
      setSaving(false);
    }
  }

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.pageSize ?? 20)));
  return (
    <div className="mx-auto max-w-[1100px] px-5 py-6 md:px-8 md:py-8">
      <PageHeader
        heading="Đơn bị khóa"
        subtitle="Đơn quá hạn giao được gửi email cho người gửi và người nhận, sau thời gian ân hạn thì khóa: tạm dừng phân công và giao hàng."
        action={<Button variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : undefined} /> Làm mới</Button>}
      />
      {data && !data.mailConfigured ? <p role="alert" className="mt-4 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">Chưa cấu hình gửi email (SMTP) nên hệ thống chưa gửi email và CHƯA khóa đơn nào. Cấu hình SMTP_HOST, SMTP_USER, SMTP_PASS trên máy chủ để bắt đầu.</p> : null}
      <div className="mt-5 flex flex-wrap gap-2">
        {VIEWS.map(([value, label]) => <button key={value} type="button" onClick={() => { setView(value); setPage(1); }} className={`rounded-full px-3 py-1.5 text-xs ${view === value ? "bg-dt-yellow text-dt-bg" : "bg-dt-panel2 text-dt-muted hover:text-dt-text"}`}>{label}</button>)}
      </div>
      {error ? <p role="alert" className="mt-4 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
      {notice ? <p role="status" className="mt-4 rounded-dt border border-dt-green/30 bg-dt-green/10 px-4 py-3 text-[12px] text-dt-green">{notice}</p> : null}
      <p className="mt-3 text-[11px] text-dt-muted">{data?.total ?? 0} đơn</p>
      <div className="mt-2 space-y-3">
        {!loading && (data?.items.length ?? 0) === 0 ? <p className="text-sm text-dt-muted">Không có đơn nào.</p> : null}
        {data?.items.map((item) => {
          const locked = Boolean(item.lockedAt) && !item.unlockedAt && !item.closedAt;
          return (
            <Card key={item.id} className={locked ? "border-dt-red/60 bg-dt-red/10" : undefined}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <Link href={`${orderBasePath}/${item.orderId}`} className="inline-flex items-center gap-1 text-[14px] font-semibold text-dt-yellow hover:underline">{item.trackingCode}<ArrowUpRight size={13} /></Link>
                  <p className="mt-1 text-[11px] text-dt-muted">Trạng thái đơn: {item.orderStatusName} · hạn giao {formatDateTime(item.dueAt)}</p>
                </div>
                <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium ${locked ? "border-dt-red/50 bg-dt-red/20 text-red-200" : "border-dt-border text-dt-muted"}`}>
                  {locked ? <><Lock size={12} /> Đang khóa</> : item.unlockedAt ? "Đã mở khóa" : item.closedAt ? "Đã đóng (đơn kết thúc)" : "Chờ khóa"}
                </span>
              </div>
              <p className="mt-2 text-[12px] text-dt-muted">
                {item.noticeStatus === "failed" && item.noticeAttempts >= 5 ? "Không gửi được email sau 5 lần, hãy liên hệ khách trực tiếp" : NOTICE_LABEL[item.noticeStatus]}{item.noticeSentAt ? ` lúc ${formatDateTime(item.noticeSentAt)}` : ""}{item.noticeRecipients ? ` tới ${item.noticeRecipients}` : ""}
                {item.lockedAt ? ` · khóa lúc ${formatDateTime(item.lockedAt)}` : item.lockDueAt && !item.unlockedAt && !item.closedAt ? ` · sẽ khóa lúc ${formatDateTime(item.lockDueAt)}` : ""}
              </p>
              {item.unlockedAt ? <p className="mt-1 text-[12px]"><span className="text-dt-muted">Mở khóa bởi {item.unlockedByName ?? "—"} lúc {formatDateTime(item.unlockedAt)}{item.newDueAt ? `, hạn mới ${formatDateTime(item.newDueAt)}` : ""}:</span> {item.unlockNote}</p> : null}
              {canUnlock && !item.unlockedAt && !item.closedAt ? <div className="mt-3"><Button variant={locked ? "primary" : "secondary"} onClick={() => openUnlock(item)}>{locked ? "Mở khóa" : "Gia hạn giao"}</Button></div> : null}
            </Card>
          );
        })}
      </div>
      {pages > 1 ? <div className="mt-4 flex items-center justify-end gap-3 text-[11px] text-dt-muted">
        <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</Button>
        <span>Trang {page}/{pages}</span>
        <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Sau</Button>
      </div> : null}

      {target ? (
        <Modal
          title={`${target.lockedAt ? "Mở khóa" : "Gia hạn giao"} · ${target.trackingCode}`}
          description="Đặt hạn giao mới và ghi lý do. Nếu quá hạn mới mà vẫn chưa giao, đơn lại được báo email và khóa như trước."
          onClose={() => setTarget(null)}
          footer={<><Button variant="secondary" onClick={() => setTarget(null)} disabled={saving}>Hủy</Button><Button onClick={() => void unlock()} disabled={saving}>{saving ? "Đang lưu..." : "Xác nhận"}</Button></>}
        >
          <div className="space-y-3">
            <TextField label="Hạn giao mới" type="datetime-local" value={newDue} onChange={(event) => setNewDue(event.target.value)} />
            <label className="flex flex-col gap-[6px]">
              <span className="text-[11px] font-medium text-dt-muted">Lý do *</span>
              <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={1000} className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[13px] text-dt-text focus:border-dt-yellow focus:outline-none" placeholder="Ví dụ: đã liên hệ khách, hẹn giao lại sau khi hàng về kho đích." />
            </label>
            {modalError ? <p role="alert" className="text-[12px] text-red-300">{modalError}</p> : null}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
