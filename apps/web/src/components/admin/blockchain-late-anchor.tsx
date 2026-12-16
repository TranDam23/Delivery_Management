// Khung cho phép ghi muộn mốc cũ.

"use client";

import { Clock3, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";
import type { LateAnchorPreview } from "@/lib/blockchain/late-anchor";

/** Tách chuỗi nhập thành danh sách mã đơn. */
function parseCodes(input: string): string[] {
  return Array.from(new Set(input.split(/[\s,;]+/).map((code) => code.trim().toUpperCase()).filter(Boolean)));
}

/**
 * Event cũ bị chặn vì một mốc muộn hơn của đơn đã lên chain trước. Blockchain không chèn vào giữa được, nhưng contract
 * vẫn cho ghi thêm, nên admin có thể chấp nhận ghi muộn: mốc cũ được ghi sau, thời gian thật nằm trong dữ liệu đã băm.
 */
export function BlockchainLateAnchor(): React.JSX.Element {
  const [codesInput, setCodesInput] = useState("");
  const [preview, setPreview] = useState<LateAnchorPreview | null>(null);
  const [updated, setUpdated] = useState<number | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState<"preview" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Thực hiện thao tác, hiển thị trạng thái đang xử lý và lỗi. */
  async function run(dryRun: boolean): Promise<void> {
    setBusy(dryRun ? "preview" : "apply");
    setError(null);
    try {
      const codes = parseCodes(codesInput);
      const body = JSON.stringify({ dryRun, ...(codes.length > 0 ? { trackingCodes: codes } : {}) });
      const result = await apiFetch<LateAnchorPreview & { updated?: number }>("/api/admin/blockchain/late-anchor", { method: "POST", body });
      setPreview(result);
      setConfirmed(false);
      setUpdated(dryRun ? null : result.updated ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thực hiện được.");
    } finally {
      setBusy(null);
    }
  }

  return <Card>
    <div>
      <CardLabel>Cho phép ghi muộn</CardLabel>
      <p className="mt-1 max-w-2xl text-[11px] leading-5 text-dt-muted">Dành cho event bị chặn với lý do &ldquo;cũ hơn event đã confirmed&rdquo;: đơn đã có mốc muộn hơn lên blockchain trước. Blockchain không chèn mốc vào giữa được, nhưng vẫn ghi thêm được. Khi cho phép ghi muộn, mốc cũ được ghi sau cùng, thứ tự trên chain khác thứ tự nghiệp vụ. Thời gian thật của sự kiện vẫn nằm trong dữ liệu đã băm và báo cáo đối chiếu sẽ gắn nhãn &ldquo;Ghi bổ sung muộn&rdquo;.</p>
    </div>
    <div className="flex flex-wrap items-end gap-2">
      <div className="w-full max-w-md"><TextField label="Mã vận đơn (tùy chọn, cách nhau bằng dấu phẩy)" value={codesInput} placeholder="Để trống để xét mọi event đang chờ" onChange={(event) => setCodesInput(event.target.value)} /></div>
      <Button variant="secondary" onClick={() => void run(true)} disabled={busy !== null}><Clock3 size={14} /> {busy === "preview" ? "Đang kiểm tra..." : "Xem trước"}</Button>
    </div>
    {error ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}

    {preview ? <>
      <p className="text-[12px] text-dt-muted">Đã xét {preview.scanned} event đang chờ, <strong className={preview.items.length > 0 ? "text-dt-yellow" : "text-dt-text"}>{preview.items.length}</strong> event bị chặn vì quy tắc thứ tự.</p>
      <div className="max-h-[300px] space-y-2 overflow-y-auto">
        {preview.items.map((item) => <div key={item.eventId} className="rounded-dt border border-dt-yellow/30 bg-dt-yellow/5 p-3 text-[12px]">
          <span className="font-medium">{item.eventLabel}</span> · <span className="text-dt-yellow">{item.trackingCode ?? "—"}</span> <span className="text-[10px] text-dt-muted">· tạo {formatDateTime(item.createdAt)}</span>
        </div>)}
      </div>
      {preview.items.length > 0 && updated === null ? <div className="space-y-2 rounded-md border border-dt-border bg-dt-panel2 p-3">
        <label className="flex items-start gap-2 text-[11px] leading-5"><input type="checkbox" className="mt-1" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> <span><ShieldAlert size={12} className="mr-1 inline text-dt-yellow" />Tôi hiểu các mốc này sẽ được ghi lên blockchain sau các mốc mới hơn của cùng đơn, và không thể xóa khỏi chain sau khi gửi.</span></label>
        <Button onClick={() => void run(false)} disabled={!confirmed || busy !== null}>{busy === "apply" ? "Đang áp dụng..." : `Cho phép ghi muộn ${preview.items.length} event`}</Button>
      </div> : null}
    </> : null}
    {updated !== null ? <p className="rounded-md border border-dt-green/30 bg-dt-green/5 px-3 py-2 text-[12px] leading-5">Đã cho phép ghi muộn {updated} event. Worker sẽ tự gửi ở lượt chạy kế tiếp.</p> : null}
  </Card>;
}
