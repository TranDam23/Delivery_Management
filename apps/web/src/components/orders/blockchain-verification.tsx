// Kết quả xác minh đơn trên blockchain.

"use client";

import { AlertTriangle, ExternalLink, RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { apiFetch } from "@/lib/api-client";
import type { TrackingResult } from "@/lib/order-ui";

type VerificationStatus = "MATCH" | "MISMATCH" | "PENDING" | "ERROR";

interface VerificationEvent {
  event_id: string;
  event_type: string | null;
  transaction_hash: string | null;
  block_number: number | null;
  tx_status: string;
  created_at: string | null;
  status: VerificationStatus;
  verified: boolean;
}

interface VerificationResult {
  status: VerificationStatus;
  dbEvents: VerificationEvent[];
  onChainEvents: Array<{ eventId: string }>;
  pendingCount: number;
  failedCount: number;
  matchedCount: number;
}

type PublicBlockchainEvent = TrackingResult["blockchainEvents"][number];

const EVENT_LABELS: Record<string, string> = {
  ORDER_CREATED: "Tạo đơn",
  PICKED_UP: "Đã lấy hàng",
  IN_WAREHOUSE: "Nhập kho",
  IN_TRANSIT: "Đang trung chuyển",
  DELIVERING: "Đang giao",
  DELIVERED: "Giao thành công",
  DELIVERY_FAILED: "Giao thất bại",
  RECEIVER_CONFIRMED: "Người nhận xác nhận",
  RETURNING: "Đang hoàn hàng",
};

/** Tên tiếng Việt của sự kiện. */
function eventLabel(eventType: string | null): string {
  if (!eventType) return "Sự kiện cần kiểm tra";
  return EVENT_LABELS[eventType] ?? eventType.replaceAll("_", " ");
}

/** Đường dẫn giao dịch trên PolygonScan. */
function transactionUrl(hash: string | null): string | null {
  return hash && /^0x[0-9a-f]{64}$/i.test(hash)
    ? `https://amoy.polygonscan.com/tx/${hash}`
    : null;
}

/** Định dạng thời gian. */
function formatTime(value: string | null): string {
  if (!value) return "Chưa có thời gian";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Chưa có thời gian"
    : new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** Tên tiếng Việt của kết quả xác minh. */
function verificationLabel(status: VerificationStatus): string {
  switch (status) {
    case "MATCH": return "Đã đối chiếu khớp";
    case "MISMATCH": return "Có dữ liệu chưa khớp";
    case "PENDING": return "Đang chờ ghi hoặc xác nhận";
    case "ERROR": return "Chưa thể xác minh đầy đủ";
  }
}

/** Màu theo kết quả xác minh. */
function verificationTone(status: VerificationStatus): string {
  switch (status) {
    case "MATCH": return "border-dt-green/30 bg-dt-green/10 text-dt-green";
    case "MISMATCH":
    case "ERROR": return "border-dt-red/30 bg-dt-red/10 text-red-200";
    case "PENDING": return "border-dt-yellow/30 bg-dt-yellow/10 text-dt-yellow";
  }
}

/** Nhãn kết quả xác minh sự kiện. */
function eventVerificationLabel(status: VerificationStatus): string {
  if (status === "MATCH") return "Đã xác minh";
  if (status === "MISMATCH") return "Có điểm chưa khớp";
  if (status === "PENDING") return "Đang chờ xác nhận";
  return "Cần kiểm tra";
}

/** Nhãn trạng thái sự kiện. */
function eventStateLabel(status: string): string {
  switch (status) {
    case "pending": return "Đang chờ ghi";
    case "submitting": return "Đang gửi giao dịch";
    case "confirmed": return "Đã xác nhận";
    case "failed": return "Giao dịch thất bại";
    default: return "Chưa xác định";
  }
}

/** Kết quả xác minh đơn trên blockchain. */
export function BlockchainVerification({
  trackingCode,
  events,
}: {
  trackingCode: string;
  events: PublicBlockchainEvent[];
}): React.JSX.Element {
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);
  const verifiedTrackingCode = useRef<string | null>(null);

  /** Xác minh đơn trên blockchain. */
  const verify = useCallback(async (): Promise<void> => {
    const currentRequestId = requestId.current + 1;
    requestId.current = currentRequestId;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const verified = await apiFetch<VerificationResult>(
        `/api/blockchain/verify/${encodeURIComponent(trackingCode)}`,
        { method: "GET", cache: "no-store" },
      );
      if (requestId.current === currentRequestId) setResult(verified);
    } catch {
      if (requestId.current === currentRequestId) {
        setError("Chưa thể xác minh Blockchain lúc này. Vui lòng thử lại sau.");
      }
    } finally {
      if (requestId.current === currentRequestId) setLoading(false);
    }
  }, [trackingCode]);

  useEffect(() => {
    if (verifiedTrackingCode.current === trackingCode) return;
    verifiedTrackingCode.current = trackingCode;
    setResult(null);
    setError(null);
    void verify();
  }, [trackingCode, verify]);

  const noBlockchainData = Boolean(
    result
    && events.length === 0
    && result.dbEvents.length === 0
    && result.onChainEvents.length === 0,
  );
  const displayEvents = result
    ? result.dbEvents.map((event) => ({
      id: event.event_id,
      event_type: event.event_type,
      transaction_hash: event.transaction_hash,
      block_number: event.block_number,
      tx_status: event.tx_status,
      created_at: event.created_at,
      verificationStatus: event.status,
    }))
    : events.map((event, index) => ({
      id: `${event.created_at}-${index}`,
      event_type: event.event_type,
      transaction_hash: event.transaction_hash,
      block_number: event.block_number,
      tx_status: event.tx_status,
      created_at: event.created_at,
      verificationStatus: null,
    }));

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 shrink-0 text-dt-yellow" size={20} aria-hidden="true" />
          <div>
            <CardLabel>Xác minh hành trình bằng Blockchain</CardLabel>
            <p className="mt-2 max-w-2xl text-[12px] leading-5 text-dt-muted">
              Blockchain giúp đối chiếu một số mốc giao nhận và phát hiện dữ liệu không khớp.
              Việc này không tự chứng minh sự kiện giao nhận ngoài thực tế.
            </p>
          </div>
        </div>
        <Button type="button" onClick={() => void verify()} disabled={loading}>
          {loading ? <RefreshCw size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
          {loading ? "Đang đối chiếu..." : result ? "Đối chiếu lại" : "Đối chiếu Blockchain"}
        </Button>
      </div>

      {error ? (
        <p role="alert" className="rounded-dt border border-dt-red/30 bg-dt-red/10 px-3 py-2 text-[11px] text-red-200">
          {error}
        </p>
      ) : null}

      {result ? (
        noBlockchainData ? (
          <div role="status" className="rounded-dt border border-dt-border bg-dt-panel2 p-4">
            <p className="text-[12px] font-medium text-dt-text">Chưa có dữ liệu Blockchain cho vận đơn này</p>
            <p className="mt-1 text-[11px] text-dt-muted">
              Hành trình nghiệp vụ vẫn có thể được theo dõi ở dòng thời gian phía trên.
            </p>
          </div>
        ) : (
          <div
            role={result.status === "MISMATCH" || result.status === "ERROR" ? "alert" : "status"}
            className={`rounded-dt border p-4 ${verificationTone(result.status)}`}
          >
            <div className="flex items-start gap-2">
              {result.status === "MISMATCH" || result.status === "ERROR"
                ? <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                : <ShieldCheck size={16} className="mt-0.5 shrink-0" aria-hidden="true" />}
              <div>
                <p className="text-[12px] font-semibold">{verificationLabel(result.status)}</p>
                <p className="mt-1 text-[11px] leading-5 opacity-90">
                  {result.status === "MATCH"
                    ? `Đã đối chiếu khớp ${result.matchedCount} sự kiện.`
                    : result.status === "PENDING"
                      ? `${result.pendingCount} sự kiện đang chờ; chưa thể xác nhận toàn bộ hành trình.`
                      : "Một số dữ liệu chưa thể đối chiếu. Thông tin kỹ thuật không được hiển thị công khai."}
                  {result.failedCount > 0 ? ` Có ${result.failedCount} sự kiện ghi nhận trạng thái thất bại.` : ""}
                </p>
              </div>
            </div>
          </div>
        )
      ) : loading ? (
        <p role="status" className="rounded-dt border border-dt-border bg-dt-panel2 p-3 text-[11px] text-dt-muted">
          Đang đối chiếu các mốc giao nhận...
        </p>
      ) : !error && events.length > 0 ? (
        <p className="text-[11px] text-dt-muted">
          Có {events.length} mốc giao nhận được ghi nhận. Hãy đối chiếu để kiểm tra bản ghi Blockchain.
        </p>
      ) : null}

      {displayEvents.length > 0 ? (
        <div className="divide-y divide-dt-border rounded-dt border border-dt-border">
          {displayEvents.map((event) => {
            const txUrl = event.tx_status === "confirmed" ? transactionUrl(event.transaction_hash) : null;
            return (
              <article key={event.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[12px] font-medium text-dt-text">{eventLabel(event.event_type)}</p>
                  <p className="mt-1 text-[10px] text-dt-muted">
                    {formatTime(event.created_at)} · {event.verificationStatus
                      ? eventVerificationLabel(event.verificationStatus)
                      : eventStateLabel(event.tx_status)}
                    {event.block_number !== null ? ` · Khối ${event.block_number}` : ""}
                  </p>
                </div>
                <div className="min-w-0 text-[10px]">
                  {txUrl ? (
                    <a
                      href={txUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-full items-center gap-1 break-all text-dt-yellow hover:underline"
                    >
                      Mở giao dịch trên Polygon Amoy <ExternalLink size={12} className="shrink-0" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="text-dt-muted">
                      {event.tx_status === "confirmed"
                        ? "Chưa có liên kết giao dịch hợp lệ."
                        : "Chưa có giao dịch được xác nhận."}
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : null}
    </Card>
  );
}
