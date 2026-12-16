// Khung xử lý sự kiện bị kẹt.

"use client";

import { RotateCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";

interface StuckEvent {
  id: string;
  trackingCode: string | null;
  eventType: string;
  createdAt: string;
  lockState: string | null;
  lockPhase: string | null;
}

/**
 * Event submitting không có transaction hash chặn cả hàng đợi vì hệ thống không biết giao dịch đã lên chain chưa.
 * Nút khôi phục hỏi contract: chưa ghi thì gửi lại được, đã ghi thì cần dán hash từ PolygonScan.
 */
export function BlockchainStuckEvents(): React.JSX.Element | null {
  const [items, setItems] = useState<StuckEvent[] | null>(null);
  const [hashes, setHashes] = useState<Record<string, string>>({});
  const [needsHash, setNeedsHash] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async () => {
    try {
      const result = await apiFetch<{ items: StuckEvent[] }>("/api/admin/blockchain/stuck-events");
      setItems(result.items);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tải được danh sách event bị kẹt.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  /** Khôi phục sự kiện bị kẹt. */
  async function recover(event: StuckEvent): Promise<void> {
    setBusyId(event.id);
    setError(null);
    setMessage(null);
    const transactionHash = (hashes[event.id] ?? "").trim();
    try {
      const result = await apiFetch<{ outcome: string }>("/api/admin/blockchain/stuck-events", {
        method: "POST",
        body: JSON.stringify({ eventId: event.id, ...(transactionHash ? { transactionHash } : {}) }),
      });
      setMessage(result.outcome === "requeued"
        ? "Contract chưa ghi event này nên đã đưa về Chờ gửi. Worker sẽ tự gửi lại."
        : "Đã gắn transaction hash. Đối soát sẽ chuyển event sang confirmed ở lượt worker kế tiếp.");
      setNeedsHash((current) => ({ ...current, [event.id]: false }));
      await load();
    } catch (caught) {
      const text = caught instanceof Error ? caught.message : "Không khôi phục được event.";
      if (text.includes("transaction hash")) setNeedsHash((current) => ({ ...current, [event.id]: true }));
      setError(text);
    } finally {
      setBusyId(null);
    }
  }

  if (!items || items.length === 0) return null;
  return (
    <Card>
      <CardLabel>Event bị kẹt (submitting, không có transaction hash)</CardLabel>
      <p className="mt-1 text-[11px] text-dt-muted">Các event này chặn mọi event khác. Worker tự khôi phục khi contract chưa ghi event. Nếu contract đã ghi, hãy dán transaction hash từ PolygonScan.</p>
      <div className="mt-3 space-y-3">
        {items.map((event) => (
          <div key={event.id} className="rounded-dt border border-dt-border p-3 text-[12px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{event.eventType} · <span className="text-dt-yellow">{event.trackingCode ?? "—"}</span></p>
                <p className="mt-1 text-[10px] text-dt-muted">Tạo lúc {formatDateTime(event.createdAt)} · Khóa gửi: {event.lockState ?? "không có"}{event.lockPhase ? ` / ${event.lockPhase}` : ""}</p>
                <p className="mt-1 font-mono text-[10px] text-dt-muted">{event.id}</p>
              </div>
              <Button variant="secondary" className="px-3 py-2 text-[11px]" disabled={busyId !== null} onClick={() => void recover(event)}><RotateCw size={13} className={busyId === event.id ? "animate-spin" : undefined} /> Kiểm tra chain và khôi phục</Button>
            </div>
            {needsHash[event.id] ? <div className="mt-3 max-w-xl">
              <TextField label="Transaction hash từ PolygonScan" placeholder="0x..." value={hashes[event.id] ?? ""} onChange={(input) => setHashes((current) => ({ ...current, [event.id]: input.target.value }))} hint="Contract đã ghi event này. Hash sẽ được đối chiếu receipt trên chain trước khi gắn." />
            </div> : null}
          </div>
        ))}
      </div>
      {message ? <p className="mt-3 text-[11px] text-dt-green">{message}</p> : null}
      {error ? <p role="alert" className="mt-3 text-[11px] text-red-300">{error}</p> : null}
    </Card>
  );
}
