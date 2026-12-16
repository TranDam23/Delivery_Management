// Khách gửi đánh giá, khiếu nại.

"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardLabel } from "@/components/ui/card";
import { SelectField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import {
  FEEDBACK_CATEGORIES, FEEDBACK_CATEGORY_LABEL, FEEDBACK_MESSAGE_MAX, type FeedbackCategory,
} from "@/lib/order-feedback";

interface FeedbackItem {
  id: string; kind: "REVIEW" | "COMPLAINT"; rating: number | null; category: FeedbackCategory | null;
  message: string; created_at: string;
}
interface FeedbackState { canSubmit: boolean; feedback: FeedbackItem[] }

/** Khách (người gửi/người nhận) gửi và xem lại ý kiến cho đơn đã giao. */
export function CustomerFeedback({ orderId }: { orderId: string }): React.JSX.Element | null {
  const [state, setState] = useState<FeedbackState | null>(null);
  const [kind, setKind] = useState<"REVIEW" | "COMPLAINT">("REVIEW");
  const [rating, setRating] = useState("5");
  const [category, setCategory] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async () => {
    try { setState(await apiFetch<FeedbackState>(`/api/orders/${encodeURIComponent(orderId)}/feedback`)); }
    catch { setState(null); }
  }, [orderId]);
  useEffect(() => { void load(); }, [load]);

  if (!state) return null;
  if (!state.canSubmit && state.feedback.length === 0) return null;
  /** Đã gửi hay chưa. */
  const submitted = state.feedback.some((item) => item.kind === kind);

  /** Kiểm tra và gửi biểu mẫu. */
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setBusy(true);
    try {
      await apiFetch(`/api/orders/${encodeURIComponent(orderId)}/feedback`, {
        method: "POST",
        body: JSON.stringify({ kind, rating: kind === "REVIEW" ? Number(rating) : null, category: category || null, message }),
      });
      setMessage(""); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Không gửi được ý kiến."); }
    finally { setBusy(false); }
  }

  return <Card>
    <CardLabel>Ý kiến về đơn hàng</CardLabel>
    {state.feedback.map((item) => <div key={item.id} className="rounded-md bg-dt-panel2 p-3 text-[12px]">
      <p className="font-medium">{item.kind === "COMPLAINT" ? "Phản ánh" : `Đánh giá ${item.rating ?? "—"}/5 sao`}{item.category ? ` · ${FEEDBACK_CATEGORY_LABEL[item.category]}` : ""}</p>
      <p className="mt-1 whitespace-pre-wrap break-words leading-5">{item.message}</p>
      <p className="mt-1 text-[10px] text-dt-muted">Gửi lúc {new Date(item.created_at).toLocaleString("vi-VN")}</p>
    </div>)}
    {state.canSubmit ? (submitted
      ? <p className="text-[11px] text-dt-muted">Bạn đã gửi {kind === "COMPLAINT" ? "phản ánh" : "đánh giá"} cho đơn này. <button type="button" className="text-dt-yellow hover:underline" onClick={() => setKind(kind === "REVIEW" ? "COMPLAINT" : "REVIEW")}>Gửi {kind === "REVIEW" ? "phản ánh" : "đánh giá"}</button></p>
      : <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 md:grid-cols-3">
          <SelectField label="Loại ý kiến" value={kind} onChange={(event) => setKind(event.target.value as "REVIEW" | "COMPLAINT")}>
            <option value="REVIEW">Đánh giá</option><option value="COMPLAINT">Phản ánh cần xử lý</option>
          </SelectField>
          {kind === "REVIEW" ? <SelectField label="Mức độ hài lòng" value={rating} onChange={(event) => setRating(event.target.value)}>
            {[5, 4, 3, 2, 1].map((value) => <option key={value} value={value}>{value} sao</option>)}
          </SelectField> : null}
          <SelectField label="Phân loại" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">Không chọn</option>
            {FEEDBACK_CATEGORIES.map((value) => <option key={value} value={value}>{FEEDBACK_CATEGORY_LABEL[value]}</option>)}
          </SelectField>
        </div>
        <label className="flex flex-col gap-[6px]"><span className="text-[11px] font-medium text-dt-muted">Nội dung * ({message.length}/{FEEDBACK_MESSAGE_MAX})</span>
          <textarea required minLength={10} maxLength={FEEDBACK_MESSAGE_MAX} rows={3} value={message} onChange={(event) => setMessage(event.target.value)}
            className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[13px] text-dt-text focus:border-dt-yellow focus:outline-none" />
        </label>
        {error ? <p role="alert" className="text-xs text-dt-red">{error}</p> : null}
        <button type="submit" disabled={busy} className="rounded-md bg-dt-yellow px-5 py-2 text-sm font-semibold text-dt-bg disabled:opacity-50">{busy ? "Đang gửi…" : "Gửi ý kiến"}</button>
      </form>) : null}
  </Card>;
}
