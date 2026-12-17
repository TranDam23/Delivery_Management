// Bảng trượt để shipper báo hàng hư hỏng kèm mô tả và ảnh.

"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { MIN_DAMAGE_DESCRIPTION } from "@/lib/damage-rules";
import { BottomSheet } from "./bottom-sheet";
import { ProofPhotoInput } from "./proof-photo-input";

/** Shipper báo hàng hư hỏng; nói rõ ai sẽ được ghi nhận chịu trách nhiệm tùy đã nhận hàng từ kho hay chưa. */
export function DamageReportSheet({ orderId, trackingCode, started, onClose, onDone }: {
  orderId: string;
  trackingCode: string;
  /** Đã ghi mốc nhận hàng và bắt đầu giao. */
  started: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}): React.JSX.Element {
  const [description, setDescription] = useState("");
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Gửi báo cáo. */
  async function submit(): Promise<void> {
    if (description.trim().length < MIN_DAMAGE_DESCRIPTION) { setError(`Mô tả hư hỏng ít nhất ${MIN_DAMAGE_DESCRIPTION} ký tự.`); return; }
    if (!photoUrl) { setError("Cần chụp ảnh hàng hư hỏng."); return; }
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/orders/${orderId}/damage-report`, { method: "POST", body: JSON.stringify({ description: description.trim(), image_urls: [photoUrl] }) });
      onDone(started
        ? "Đã báo hàng hư hỏng. Hãy mang kiện về kho và chọn Thất bại để nhân viên kho nhận lại; điều phối viên sẽ xử lý tiếp."
        : "Đã báo hàng hư hỏng. Đừng nhận kiện này; điều phối viên sẽ xử lý tiếp.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không gửi được báo cáo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      open
      title="Báo hàng hư hỏng"
      onClose={onClose}
      footer={(
        <button type="button" disabled={busy || uploading} onClick={() => void submit()} className="flex min-h-12 w-full items-center justify-center rounded-dt bg-dt-red text-[15px] font-semibold text-white disabled:opacity-50">
          {busy ? "Đang gửi..." : uploading ? "Đợi tải ảnh xong..." : "Gửi báo cáo"}
        </button>
      )}
    >
      <p className="font-mono text-[14px] font-semibold text-dt-yellow">{trackingCode}</p>
      <p className="mt-2 rounded-dt border border-dt-border bg-dt-panel2 p-3 text-[12px] leading-5 text-dt-muted">
        {started
          ? "Bạn đã nhận hàng từ kho nên bạn sẽ được ghi nhận chịu trách nhiệm cho đến khi điều phối viên kết luận."
          : "Bạn chưa nhận hàng từ kho nên nhân viên kho ghi nhận gần nhất của đơn sẽ chịu trách nhiệm. Đừng bấm nhận hàng với kiện này."}
      </p>
      <div className="mt-4 space-y-4">
        <label className="block">
          <span className="mb-2 block text-[12px] font-medium">Mô tả hư hỏng <span className="text-dt-yellow">*</span></span>
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={3} maxLength={1000} placeholder="Ví dụ: móp góc hộp, thấm nước, rách bao bì" className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[14px] text-dt-text placeholder:text-dt-muted focus:border-dt-yellow focus:outline-none" />
        </label>
        <ProofPhotoInput label="Ảnh hàng hư hỏng" required value={photoUrl} onChange={setPhotoUrl} onUploadingChange={setUploading} />
        {error ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[13px] text-red-200">{error}</p> : null}
      </div>
    </BottomSheet>
  );
}
