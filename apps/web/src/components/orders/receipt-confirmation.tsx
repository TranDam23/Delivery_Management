// Người nhận xác nhận đã nhận hàng.

"use client";

import { CheckCircle2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";

/** Người nhận xác nhận trên hệ thống rằng đã nhận được hàng (sau khi đơn giao thành công). */
export function ReceiptConfirmation({ orderId, confirmedAt, onConfirmed }: { orderId: string; confirmedAt: string | null; onConfirmed: () => void }): React.JSX.Element {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (confirmedAt) {
    return <p className="flex items-center gap-2 rounded-dt border border-dt-green/40 bg-dt-green/10 px-4 py-3 text-[12px] text-dt-green"><CheckCircle2 size={15} /> Người nhận đã xác nhận nhận hàng lúc {formatDateTime(confirmedAt)}.</p>;
  }

  /** Xác nhận thao tác rồi gửi lên server. */
  async function confirm(): Promise<void> {
    if (!window.confirm("Xác nhận bạn đã nhận được hàng? Thao tác này được ghi lại và không hoàn tác được.")) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/orders/${encodeURIComponent(orderId)}/confirm-receipt`, { method: "POST", body: JSON.stringify({ note: note.trim() || undefined }) });
      onConfirmed();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không xác nhận được. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="border-dt-green/40">
      <CardLabel>Xác nhận đã nhận hàng</CardLabel>
      <p className="text-[12px] text-dt-muted">Đơn đã được báo giao thành công. Hãy xác nhận sau khi bạn thực sự nhận được hàng.</p>
      <TextField label="Ghi chú (không bắt buộc)" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
      {error ? <p role="alert" className="text-[12px] text-red-300">{error}</p> : null}
      <div><Button onClick={() => void confirm()} disabled={saving}><CheckCircle2 size={14} /> {saving ? "Đang xác nhận..." : "Tôi đã nhận hàng"}</Button></div>
    </Card>
  );
}
