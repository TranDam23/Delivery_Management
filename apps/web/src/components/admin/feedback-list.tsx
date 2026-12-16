// Danh sách phản hồi khách hàng.

"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Card, CardLabel } from "@/components/ui/card";
import { SelectField, TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { FEEDBACK_CATEGORY_LABEL, type FeedbackCategory } from "@/lib/order-feedback";

interface Item {
  id: string; order_id: string; kind: string; rating: number | null; category: FeedbackCategory | null;
  message: string; author_role: string | null; created_at: string;
  orders: { tracking_code: string } | { tracking_code: string }[] | null;
}
interface ListResult { items: Item[]; total: number; page: number; pageSize: number }

const ROLE_LABEL: Record<string, string> = { SENDER: "Người gửi", RECEIVER: "Người nhận", GUEST_RECEIVER: "Người nhận (khách)" };

/** Danh sách phản hồi khách hàng. */
export function FeedbackList(): React.JSX.Element {
  const [rating, setRating] = useState("");
  const [kind, setKind] = useState("");
  const [tracking, setTracking] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResult | null>(null);
  const [error, setError] = useState("");

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async () => {
    setError("");
    const query = new URLSearchParams({ page: String(page) });
    if (rating) query.set("rating", rating);
    if (kind) query.set("kind", kind);
    if (tracking.trim()) query.set("tracking", tracking.trim());
    try { setData(await apiFetch<ListResult>(`/api/admin/feedback?${query.toString()}`)); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Không tải được ý kiến."); }
  }, [page, rating, kind, tracking]);
  useEffect(() => { void load(); }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return <div className="space-y-4">
    <div><h1 className="text-2xl font-semibold">Ý kiến khách hàng</h1><p className="mt-1 text-xs text-dt-muted">{data ? `${data.total} ý kiến` : "Đang tải…"}</p></div>
    <Card><div className="grid gap-3 md:grid-cols-3">
      <SelectField label="Số sao" value={rating} onChange={(event) => { setRating(event.target.value); setPage(1); }}>
        <option value="">Tất cả</option>{[5, 4, 3, 2, 1].map((value) => <option key={value} value={value}>{value} sao</option>)}
      </SelectField>
      <SelectField label="Loại" value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }}>
        <option value="">Tất cả</option><option value="REVIEW">Đánh giá</option><option value="COMPLAINT">Phản ánh</option>
      </SelectField>
      <TextField label="Mã đơn" value={tracking} onChange={(event) => { setTracking(event.target.value); setPage(1); }} />
    </div></Card>
    {error ? <Card><p role="alert" className="text-sm text-dt-red">{error}</p></Card> : null}
    {data?.items.length === 0 ? <Card><p className="text-sm text-dt-muted">Chưa có ý kiến phù hợp.</p></Card> : null}
    {data?.items.map((item) => {
      const order = Array.isArray(item.orders) ? item.orders[0] : item.orders;
      return <Card key={item.id}>
        <CardLabel>{item.kind === "COMPLAINT" ? "Phản ánh" : `Đánh giá ${item.rating ?? "—"}/5 sao`}{item.category ? ` · ${FEEDBACK_CATEGORY_LABEL[item.category]}` : ""}</CardLabel>
        <p className="whitespace-pre-wrap break-words text-sm leading-6">{item.message}</p>
        <p className="text-xs text-dt-muted">
          <Link href={`/dashboard/admin/orders/${encodeURIComponent(item.order_id)}`} className="text-dt-yellow hover:underline">{order?.tracking_code ?? item.order_id}</Link>
          {" · "}{ROLE_LABEL[item.author_role ?? ""] ?? "Không rõ"} · {new Date(item.created_at).toLocaleString("vi-VN")}
        </p>
      </Card>;
    })}
    <div className="flex items-center gap-3 text-xs text-dt-muted">
      <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-md border border-dt-border px-3 py-1 disabled:opacity-40">Trước</button>
      <span>Trang {page}/{pages}</span>
      <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="rounded-md border border-dt-border px-3 py-1 disabled:opacity-40">Sau</button>
    </div>
  </div>;
}
