// Khung bổ sung sự kiện kho vào hàng đợi.

"use client";

import { CheckCircle2, DatabaseBackup, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";
import { eventLabel } from "@/lib/blockchain/integrity-analysis";
import type { BackfillApplyResult, BackfillPlan } from "@/lib/blockchain/backfill-warehouse-outbox-run";

/** Tách chuỗi nhập thành danh sách mã đơn. */
function parseCodes(input: string): string[] {
  return Array.from(new Set(input.split(/[\s,;]+/).map((code) => code.trim().toUpperCase()).filter(Boolean)));
}

/**
 * Bổ sung bản ghi Outbox cho sự kiện nhập/xuất kho xảy ra khi việc ghi Blockchain đang tắt. Các event đó không có
 * Outbox nên chặn mọi event sau của đơn. Công cụ chỉ thêm bản ghi mới ở trạng thái chờ gửi, worker sẽ gửi như bình thường.
 */
export function WarehouseOutboxBackfill(): React.JSX.Element {
  const [codesInput, setCodesInput] = useState("");
  const [plan, setPlan] = useState<BackfillPlan | null>(null);
  const [result, setResult] = useState<BackfillApplyResult | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [allowLate, setAllowLate] = useState(false);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Thực hiện thao tác, hiển thị trạng thái đang xử lý và lỗi. */
  async function run(dryRun: boolean): Promise<void> {
    setBusy(dryRun ? "preview" : "apply");
    setError(null);
    if (dryRun) setResult(null);
    try {
      const codes = parseCodes(codesInput);
      const body = JSON.stringify({ dryRun, ...(dryRun ? {} : { allowLate }), ...(codes.length > 0 ? { trackingCodes: codes } : {}) });
      if (dryRun) {
        setPlan(await apiFetch<BackfillPlan>("/api/admin/blockchain/backfill-warehouse-outbox", { method: "POST", body }));
        setConfirmed(false);
        setAllowLate(false);
      } else {
        const applied = await apiFetch<BackfillApplyResult>("/api/admin/blockchain/backfill-warehouse-outbox", { method: "POST", body });
        setResult(applied);
        setPlan(applied);
        setConfirmed(false);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thực hiện được.");
    } finally {
      setBusy(null);
    }
  }

  return <Card>
    <div>
      <CardLabel>Bổ sung Outbox cho sự kiện kho cũ</CardLabel>
      <p className="mt-1 max-w-2xl text-[11px] leading-5 text-dt-muted">Các lần nhập/xuất kho xảy ra khi việc ghi Blockchain đang tắt không có bản ghi Outbox, nên chặn mọi event sau của đơn. Công cụ này tìm những sự kiện đó và thêm bản ghi chờ gửi theo đúng thứ tự thời gian. Chỉ thêm mới, không sửa hay xóa dữ liệu cũ.</p>
    </div>
    <div className="flex flex-wrap items-end gap-2">
      <div className="w-full max-w-md"><TextField label="Mã vận đơn (tùy chọn, cách nhau bằng dấu phẩy)" value={codesInput} placeholder="Để trống để quét mọi đơn đã có sự kiện Blockchain" onChange={(event) => setCodesInput(event.target.value)} /></div>
      <Button variant="secondary" onClick={() => void run(true)} disabled={busy !== null}><DatabaseBackup size={14} /> {busy === "preview" ? "Đang quét..." : "Xem trước"}</Button>
    </div>
    {error ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}

    {plan ? <>
      <div className="flex flex-wrap items-center gap-4 text-[12px]">
        <span className="text-dt-muted">Đã quét {plan.ordersScanned} đơn</span>
        <span className="inline-flex items-center gap-1 text-dt-green"><CheckCircle2 size={14} /> {plan.addable} sự kiện bổ sung được</span>
        {plan.lateAddable > 0 ? <span className="inline-flex items-center gap-1 text-dt-yellow"><ShieldAlert size={14} /> {plan.lateAddable} sự kiện cần ghi muộn</span> : null}
        <span className={`inline-flex items-center gap-1 ${plan.blocked > 0 ? "text-dt-yellow" : "text-dt-muted"}`}><ShieldAlert size={14} /> {plan.blocked} sự kiện không nên bổ sung</span>
      </div>
      {plan.candidates.length === 0 ? <p className="text-[12px] text-dt-muted">Không có sự kiện kho nào thiếu Outbox.</p> : null}
      <div className="max-h-[360px] space-y-2 overflow-y-auto">
        {plan.candidates.map((candidate) => <div key={candidate.warehouseEventId} className={`rounded-dt border p-3 text-[12px] ${candidate.blockedReason ? "border-dt-yellow/30 bg-dt-yellow/5" : "border-dt-border"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p><span className="font-medium">{eventLabel(candidate.chainEventType)}</span> · <span className="text-dt-yellow">{candidate.trackingCode}</span> <span className="text-[10px] text-dt-muted">· {candidate.warehouseName ?? "Kho"} · {formatDateTime(candidate.eventTime)}</span></p>
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${candidate.blockedReason || candidate.needsLateAnchor ? "border-dt-yellow/40 text-dt-yellow" : "border-dt-green/40 bg-dt-green/10 text-dt-green"}`}>{candidate.blockedReason ? "Không bổ sung" : candidate.needsLateAnchor ? "Cần ghi muộn" : "Bổ sung được"}</span>
          </div>
          {candidate.blockedReason ? <p className="mt-2 text-[11px] leading-5 text-dt-muted">{candidate.blockedReason}</p> : null}
          {candidate.needsLateAnchor ? <p className="mt-2 text-[11px] leading-5 text-dt-muted">Đơn đã có mốc muộn hơn lên blockchain. Chỉ gửi được nếu cho phép ghi muộn (mốc này sẽ nằm sau các mốc mới hơn trên chain).</p> : null}
        </div>)}
      </div>

      {plan.addable + plan.lateAddable > 0 && !result ? <div className="space-y-2 rounded-md border border-dt-border bg-dt-panel2 p-3">
        {plan.lateAddable > 0 ? <label className="flex items-start gap-2 text-[11px] leading-5"><input type="checkbox" className="mt-1" checked={allowLate} onChange={(event) => setAllowLate(event.target.checked)} /> Cho phép ghi muộn {plan.lateAddable} sự kiện của đơn đã có mốc muộn hơn lên chain (thứ tự trên chain sẽ khác thứ tự nghiệp vụ).</label> : null}
        <label className="flex items-start gap-2 text-[11px] leading-5"><input type="checkbox" className="mt-1" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> Tôi hiểu các mốc kho cũ này sẽ được ghi lên blockchain vào thời điểm hiện tại (thời gian thật của sự kiện vẫn nằm trong dữ liệu đã băm) và không thể xóa khỏi chain sau khi gửi.</label>
        <Button onClick={() => void run(false)} disabled={!confirmed || busy !== null}>{busy === "apply" ? "Đang bổ sung..." : `Bổ sung ${plan.addable + (allowLate ? plan.lateAddable : 0)} sự kiện`}</Button>
      </div> : null}
    </> : null}

    {result ? <div className={`rounded-md border px-3 py-2 text-[12px] leading-5 ${result.disabled || result.failed > 0 ? "border-dt-yellow/30 bg-dt-yellow/5" : "border-dt-green/30 bg-dt-green/5"}`}>
      <p>Đã thêm <strong>{result.created}</strong> bản ghi Outbox, bỏ qua {result.skipped}, lỗi {result.failed}.</p>
      {result.disabled ? <p className="text-dt-yellow">Việc ghi Blockchain đang tắt (BLOCKCHAIN_WRITE_ENABLED) nên chưa thêm được gì.</p> : null}
      {result.created > 0 ? <p className="text-dt-muted">Worker sẽ tự gửi các event này. Dùng khối &ldquo;Vì sao event chưa được gửi&rdquo; để theo dõi.</p> : null}
      {result.items.filter((item) => item.outcome === "failed").map((item) => <p key={item.warehouseEventId} className="text-red-300">{item.trackingCode}: {item.reason}</p>)}
    </div> : null}
  </Card>;
}
