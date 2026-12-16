// Khung giải thích sự kiện đang chờ.

"use client";

import { CheckCircle2, HelpCircle, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";
import type { PendingReason } from "@/lib/blockchain/pending-reasons";

interface ReasonsResponse {
  total: number;
  items: PendingReason[];
}

/** Giải thích vì sao các event "Chờ gửi" chưa được gửi, dùng đúng bộ kiểm tra điều kiện của worker. Chỉ kiểm tra. */
export function BlockchainPendingReasons(): React.JSX.Element {
  const [data, setData] = useState<ReasonsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Chạy kiểm tra. */
  async function check(): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      setData(await apiFetch<ReasonsResponse>("/api/admin/blockchain/pending-reasons"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không kiểm tra được lý do.");
    } finally {
      setLoading(false);
    }
  }

  const blocked = data ? data.items.filter((item) => !item.eligible) : [];
  const ready = data ? data.items.length - blocked.length : 0;

  return <Card>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <CardLabel>Vì sao event chưa được gửi</CardLabel>
        <p className="mt-1 max-w-2xl text-[11px] leading-5 text-dt-muted">Chạy bộ kiểm tra điều kiện của worker trên các event đang chờ gửi để biết event nào sẽ được gửi ở lượt kế tiếp và event nào đang bị chặn, kèm lý do. Chỉ kiểm tra, không gửi giao dịch.</p>
      </div>
      <Button variant="secondary" onClick={() => void check()} disabled={loading}><HelpCircle size={14} /> {loading ? "Đang kiểm tra..." : data ? "Kiểm tra lại" : "Kiểm tra lý do"}</Button>
    </div>
    {error ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}
    {data ? <>
      <div className="flex flex-wrap items-center gap-4 text-[12px]">
        <span className="inline-flex items-center gap-1 text-dt-green"><CheckCircle2 size={14} /> {ready} event sẽ được worker gửi</span>
        <span className={`inline-flex items-center gap-1 ${blocked.length > 0 ? "text-red-300" : "text-dt-muted"}`}><ShieldAlert size={14} /> {blocked.length} event đang bị chặn</span>
        {data.total > data.items.length ? <span className="text-[11px] text-dt-muted">Đang hiển thị {data.items.length} event cũ nhất trong {data.total}</span> : null}
      </div>
      {data.items.length === 0 ? <p className="text-[12px] text-dt-muted">Không có event nào đang chờ gửi.</p> : null}
      <div className="space-y-2">
        {data.items.map((item) => <div key={item.eventId} className={`rounded-dt border p-3 text-[12px] ${item.eligible ? "border-dt-green/30" : "border-dt-red/40 bg-dt-red/5"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p><span className="font-medium">{item.eventLabel}</span> · <span className="text-dt-yellow">{item.trackingCode ?? "—"}</span> <span className="text-[10px] text-dt-muted">· {formatDateTime(item.createdAt)}</span></p>
            <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${item.eligible ? "border-dt-green/40 bg-dt-green/10 text-dt-green" : "border-dt-red/40 bg-dt-red/10 text-red-300"}`}>{item.eligible ? "Đủ điều kiện gửi" : "Bị chặn"}</span>
          </div>
          {!item.eligible ? <>
            <p className="mt-2 leading-5">{item.reason}</p>
            {item.hint ? <p className="mt-1 text-[11px] leading-5 text-dt-muted">Gợi ý: {item.hint}</p> : null}
          </> : null}
        </div>)}
      </div>
    </> : null}
  </Card>;
}
