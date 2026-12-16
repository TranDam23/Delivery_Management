// Màn hình thu hộ và đối soát.

"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { Download, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { COD_LABEL, REMIT_METHOD_LABEL, codStateLabel, computeCodFee, type CodListItem, type CodState, type RemitMethod } from "@/lib/cod";
import { formatDateTime, formatVnd } from "@/lib/order-ui";

interface CodPageResult { items: CodListItem[]; total: number; page: number; pageSize: number; feePercent?: number; feeMin?: number }
type Filter = "all" | CodState;

/** Màn hình thu hộ và đối soát. */
export function CodPage({ canReconcile = false, canOpenOrder = !canReconcile }: { canReconcile?: boolean; canOpenOrder?: boolean }): React.JSX.Element {
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<Filter>("all");
  const [result, setResult] = useState<CodPageResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);
  const [exporting, setExporting] = useState(false);
  const [remitTarget, setRemitTarget] = useState<CodListItem | null>(null);
  const [remitMethod, setRemitMethod] = useState<RemitMethod>("bank_transfer");
  const [remitReference, setRemitReference] = useState("");
  const [remitAccount, setRemitAccount] = useState("");
  const [remitNote, setRemitNote] = useState("");
  const [remitError, setRemitError] = useState<string | null>(null);
  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async () => {
    const version = requestVersion.current + 1;
    requestVersion.current = version;
    setLoading(true);
    try {
      const nextResult = await apiFetch<CodPageResult>(`/api/cod?page=${page}&status=${encodeURIComponent(filter)}`);
      if (requestVersion.current === version) {
        setResult(nextResult);
        setError(null);
      }
    } catch (caught) {
      if (requestVersion.current === version) setError(caught instanceof Error ? caught.message : "Không tải được COD");
    } finally {
      if (requestVersion.current === version) setLoading(false);
    }
  }, [page, filter]);
  useEffect(() => { void load(); }, [load]);
  const items = result?.items ?? [];
  /** Tổng số trang. */
  const pageTotal = items.reduce((sum, item) => sum + item.amount, 0);

  /** Xuất danh sách thu hộ. */
  async function exportCod() {
    setExporting(true);
    setError(null);
    try {
      await downloadAuthenticatedFile(`/api/cod?export=1&status=${encodeURIComponent(filter)}`, "cod.csv");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Không xuất được danh sách COD"); }
    finally { setExporting(false); }
  }

  /** Mở hộp thoại chuyển tiền. */
  function openRemit(item: CodListItem) {
    setRemitTarget(item);
    setRemitMethod("bank_transfer");
    setRemitReference("");
    setRemitAccount("");
    setRemitNote("");
    setRemitError(null);
  }

  /** Chuyển trả tiền thu hộ cho người gửi. */
  async function remit() {
    if (!remitTarget) return;
    if (remitMethod === "bank_transfer" && !remitReference.trim()) { setRemitError("Chuyển khoản phải ghi mã giao dịch ngân hàng để đối chiếu."); return; }
    setBusyId(remitTarget.id);
    setRemitError(null);
    try {
      await apiFetch("/api/cod", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: remitTarget.id, action: "remit", method: remitMethod, reference: remitReference.trim() || undefined, account: remitAccount.trim() || undefined, note: remitNote.trim() || undefined }),
      });
      setRemitTarget(null);
      await load();
    } catch (caught) { setRemitError(caught instanceof Error ? caught.message : "Ghi nhận chuyển trả thất bại"); }
    finally { setBusyId(null); }
  }

  /** Xác nhận đã đối soát tiền thu hộ. */
  async function reconcile(item: CodListItem) {
    if (!window.confirm(`Xác nhận đã đối chiếu ${formatVnd(item.amount)} COD của đơn ${item.trackingCode}? Sau đối soát, hãy chuyển tiền cho người gửi rồi bấm "Ghi nhận đã chuyển trả".`)) return;
    setBusyId(item.id);
    setError(null);
    try {
      await apiFetch("/api/cod", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderId: item.id }) });
      await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Đối soát thất bại"); }
    finally { setBusyId(null); }
  }

  return <div className="space-y-5 text-dt-text">
    <div><h1 className="text-2xl font-bold">COD & đối soát</h1><p className="mt-2 text-sm text-dt-muted">Theo dõi tiền thu hộ theo từng đơn. Phí vận chuyển được hạch toán riêng; đối soát không đồng nghĩa đã chuyển trả.</p></div>
    <div className="rounded-dt border border-dt-border bg-dt-panel p-4 text-sm">
      <p className="font-medium">Quy trình thu hộ</p>
      <p className="mt-2 text-dt-muted">Chưa thu → Shipper xác nhận thu và gửi ảnh giao hàng → Shipper nộp tiền về bưu cục, nhân viên kho xác nhận → Điều phối/Quản trị đối soát → Chuyển trả người gửi và ghi nhận trên hệ thống.</p>
      <p className="mt-2 text-amber-300">Hệ thống không tự chuyển tiền: nhân viên chuyển khoản cho người gửi bên ngoài rồi ghi nhận lại để lưu vết.</p>
    </div>
    <div className="flex flex-wrap items-center gap-2 print:hidden" aria-label="Lọc trạng thái COD">
      {(["all", "pending", "collected", "reconciled", "void"] as Filter[]).map((value) => <button key={value} type="button" onClick={() => { setFilter(value); setPage(1); }} className={`rounded-md border px-3 py-2 text-xs ${filter === value ? "border-dt-yellow text-dt-yellow" : "border-dt-border text-dt-muted"}`}>{value === "all" ? "Tất cả" : COD_LABEL[value]}</button>)}
      <span className="ml-auto flex gap-2"><Button variant="secondary" onClick={() => void exportCod()} disabled={exporting || (result?.total ?? 0) === 0}><Download size={14} /> {exporting ? "Đang xuất..." : "Xuất Excel (.csv)"}</Button><Button variant="secondary" onClick={() => window.print()}><Printer size={14} /> In / lưu PDF</Button></span>
    </div>
    <p className="text-sm text-dt-muted">Tổng COD các đơn trong trang này: <span className="font-semibold text-dt-text">{formatVnd(pageTotal)}</span></p>
    {error ? <p role="alert" className="text-sm text-dt-red">{error}</p> : null}
    <div className="overflow-x-auto rounded-dt border border-dt-border bg-dt-panel">
      <table className="w-full min-w-[900px] text-left text-xs"><thead className="border-b border-dt-border text-dt-muted"><tr><th className="p-3">Mã đơn</th><th className="p-3">Người gửi</th><th className="p-3">COD phải thu</th><th className="p-3">Trạng thái</th><th className="p-3">Thời gian thu</th><th className="p-3">Đối soát</th><th className="p-3">Thao tác</th></tr></thead><tbody>
        {items.map((item) => <tr key={item.id} className="border-b border-dt-border/60 last:border-0"><td className="p-3">{canOpenOrder ? <Link className="text-dt-yellow hover:underline" href={`/orders/${item.id}`}>{item.trackingCode}</Link> : <span className="text-dt-yellow">{item.trackingCode}</span>}</td><td className="p-3">{item.senderName}</td><td className="p-3 font-semibold">{formatVnd(item.amount)}</td><td className="p-3">{item.codStatus === "pending" && item.orderStatus === "DELIVERED" ? <span className="text-dt-red">Đã giao nhưng thiếu bản ghi thu COD — cần kiểm tra</span> : codStateLabel(item.codStatus, item.remittedAt, item.handedOverAt, item.orderStatus)}{item.remittedAt && item.remitAmount !== null ? <span className="mt-1 block text-[11px] text-dt-muted">{item.remitMethod ? REMIT_METHOD_LABEL[item.remitMethod] : ""}{item.remitReference ? ` · Mã GD ${item.remitReference}` : ""} · Thực chuyển {formatVnd(item.remitAmount)}{item.remitFee > 0 ? ` (đã trừ phí COD ${formatVnd(item.remitFee)})` : ""}</span> : null}</td><td className="p-3">{item.collectedAt ? formatDateTime(item.collectedAt) : "—"}</td><td className="p-3">{item.reconciledAt ? formatDateTime(item.reconciledAt) : "—"}</td><td className="p-3">{canReconcile && item.codStatus === "collected" && !item.handedOverAt ? <span className="text-dt-muted">Chờ shipper nộp tiền</span> : canReconcile && item.codStatus === "collected" ? <button type="button" disabled={busyId === item.id} onClick={() => void reconcile(item)} className="rounded-md border border-dt-yellow px-3 py-2 text-dt-yellow disabled:opacity-50">{busyId === item.id ? "Đang lưu..." : "Xác nhận đối soát"}</button> : canReconcile && item.codStatus === "reconciled" && !item.remittedAt ? <button type="button" disabled={busyId === item.id} onClick={() => openRemit(item)} className="rounded-md border border-dt-green px-3 py-2 text-dt-green disabled:opacity-50">{busyId === item.id ? "Đang lưu..." : "Ghi nhận đã chuyển trả"}</button> : "—"}</td></tr>)}
        {!loading && !items.length ? <tr><td colSpan={7} className="p-5 text-center text-dt-muted">Không có đơn COD trong trang này.</td></tr> : null}
      </tbody></table>
    </div>
    {loading ? <p className="text-sm text-dt-muted">Đang tải...</p> : null}
    <div className="flex items-center justify-between text-xs text-dt-muted"><span>Trang {page} / {Math.max(1, Math.ceil((result?.total ?? 0) / (result?.pageSize ?? 20)))} · {result?.total ?? 0} đơn COD</span><div className="flex gap-2"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded border border-dt-border px-3 py-2 disabled:opacity-40">Trước</button><button type="button" disabled={loading || page * (result?.pageSize ?? 20) >= (result?.total ?? 0)} onClick={() => setPage((value) => value + 1)} className="rounded border border-dt-border px-3 py-2 disabled:opacity-40">Tiếp</button></div></div>
    {remitTarget ? (() => {
      const fee = computeCodFee(remitTarget.amount, result?.feePercent ?? 0, result?.feeMin ?? 0);
      return <Modal
        title={`Ghi nhận chuyển trả COD · ${remitTarget.trackingCode}`}
        description="Hệ thống không tự chuyển tiền. Hãy chuyển cho người gửi bên ngoài rồi nhập chứng từ để lưu vết và đối chiếu."
        onClose={() => setRemitTarget(null)}
        footer={<><Button variant="secondary" onClick={() => setRemitTarget(null)} disabled={busyId === remitTarget.id}>Đóng</Button><Button onClick={() => void remit()} disabled={busyId === remitTarget.id}>{busyId === remitTarget.id ? "Đang lưu..." : "Xác nhận đã chuyển"}</Button></>}
      >
        <div className="space-y-3">
          <div className="rounded-md bg-dt-panel2 p-3 text-xs leading-6">
            <p>COD đã đối soát: <strong>{formatVnd(remitTarget.amount)}</strong></p>
            <p>Phí dịch vụ COD khấu trừ: <strong>{formatVnd(fee)}</strong>{(result?.feePercent ?? 0) > 0 ? ` (${result?.feePercent}%, tối thiểu ${formatVnd(result?.feeMin ?? 0)})` : " (hiện không thu phí)"}</p>
            <p>Số tiền thực chuyển cho người gửi: <strong className="text-dt-yellow">{formatVnd(remitTarget.amount - fee)}</strong></p>
          </div>
          <SelectField label="Hình thức chuyển trả" value={remitMethod} onChange={(event) => setRemitMethod(event.target.value as RemitMethod)}>
            {(Object.keys(REMIT_METHOD_LABEL) as RemitMethod[]).map((key) => <option key={key} value={key}>{REMIT_METHOD_LABEL[key]}</option>)}
          </SelectField>
          <TextField label={remitMethod === "bank_transfer" ? "Mã giao dịch ngân hàng *" : "Mã giao dịch / biên nhận"} value={remitReference} onChange={(event) => setRemitReference(event.target.value)} />
          <TextField label="Tài khoản / người nhận tiền" value={remitAccount} onChange={(event) => setRemitAccount(event.target.value)} placeholder="Ví dụ: Vietcombank 0123456789 - NGUYEN VAN A" />
          <TextField label="Ghi chú" value={remitNote} onChange={(event) => setRemitNote(event.target.value)} />
          {remitError ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{remitError}</p> : null}
        </div>
      </Modal>;
    })() : null}
    <p className="text-xs text-dt-muted">Bộ lọc trạng thái được áp dụng trên toàn bộ danh sách; tổng tiền trên đây là tổng của trang hiện tại.</p>
  </div>;
}
