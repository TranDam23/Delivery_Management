// Khung tính bù mã băm.

"use client";

import { Fingerprint } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";
import type { MissingHashApplyResult, MissingHashPreview } from "@/lib/blockchain/materialize-missing-hashes";

/**
 * Event giao nhận cũ (tạo khi ghi Blockchain đang tắt) có payload nhưng chưa có hash nên worker từ chối với lý do
 * "thiếu event_data_hash hợp lệ". Công cụ tính hash từ payload đã lưu bằng đúng bước mà hệ thống dùng cho event mới.
 */
export function BlockchainMissingHash(): React.JSX.Element {
  const [preview, setPreview] = useState<MissingHashPreview | null>(null);
  const [result, setResult] = useState<MissingHashApplyResult | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Thực hiện thao tác, hiển thị trạng thái đang xử lý và lỗi. */
  async function run(dryRun: boolean): Promise<void> {
    setBusy(dryRun ? "preview" : "apply");
    setError(null);
    try {
      const body = JSON.stringify({ dryRun });
      if (dryRun) {
        setPreview(await apiFetch<MissingHashPreview>("/api/admin/blockchain/materialize-hashes", { method: "POST", body }));
        setResult(null);
      } else {
        const applied = await apiFetch<MissingHashApplyResult>("/api/admin/blockchain/materialize-hashes", { method: "POST", body });
        setResult(applied);
        setPreview(applied);
      }
      setConfirmed(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thực hiện được.");
    } finally {
      setBusy(null);
    }
  }

  return <Card>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <CardLabel>Hoàn thiện hash cho event cũ</CardLabel>
        <p className="mt-1 max-w-2xl text-[11px] leading-5 text-dt-muted">Dành cho event bị chặn với lý do &ldquo;thiếu event_data_hash hợp lệ&rdquo;. Hash là keccak256 của payload đã lưu nên không thể nhập tay trong database. Công cụ này tính hash từ payload đã lưu, không đổi payload.</p>
      </div>
      <Button variant="secondary" onClick={() => void run(true)} disabled={busy !== null}><Fingerprint size={14} /> {busy === "preview" ? "Đang kiểm tra..." : "Xem trước"}</Button>
    </div>
    {error ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}
    {preview ? <>
      <p className="text-[12px] text-dt-muted">{preview.total === 0 ? "Không có event nào thiếu hash." : `${preview.total} event đang chờ nhưng chưa có hash.`}</p>
      <div className="max-h-[300px] space-y-2 overflow-y-auto">
        {preview.items.map((item) => <div key={item.eventId} className="rounded-dt border border-dt-yellow/30 bg-dt-yellow/5 p-3 text-[12px]">
          <span className="font-medium">{item.eventLabel}</span> · <span className="text-dt-yellow">{item.trackingCode ?? "—"}</span> <span className="text-[10px] text-dt-muted">· tạo {formatDateTime(item.createdAt)}</span>
        </div>)}
      </div>
      {preview.items.length > 0 && !result ? <div className="space-y-2 rounded-md border border-dt-border bg-dt-panel2 p-3">
        <label className="flex items-start gap-2 text-[11px] leading-5"><input type="checkbox" className="mt-1" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> Tôi đồng ý tính và lưu hash cho các event này để worker có thể gửi chúng lên blockchain.</label>
        <Button onClick={() => void run(false)} disabled={!confirmed || busy !== null}>{busy === "apply" ? "Đang tính hash..." : `Hoàn thiện hash ${preview.items.length} event`}</Button>
      </div> : null}
    </> : null}
    {result ? <p className={`rounded-md border px-3 py-2 text-[12px] leading-5 ${result.failed > 0 ? "border-dt-yellow/30 bg-dt-yellow/5" : "border-dt-green/30 bg-dt-green/5"}`}>Đã hoàn thiện hash {result.materialized}/{result.items.length} event{result.failed > 0 ? `, lỗi ${result.failed}` : ""}. Worker sẽ gửi ở lượt chạy kế tiếp; dùng khối &ldquo;Vì sao event chưa được gửi&rdquo; để xem còn lý do nào chặn.</p> : null}
  </Card>;
}
