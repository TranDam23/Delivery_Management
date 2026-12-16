// Màn hình tra cứu và hành trình.

"use client";

import { ArrowLeft, Search, ShieldCheck, Truck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { Button, buttonClassName } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime, relationValue, statusLabel, type TrackingResult } from "@/lib/order-ui";
import { OrderStatusCode } from "@delivery/shared";
import { RecipientFeedback } from "@/components/orders/recipient-feedback";
import { TrackingTimeline } from "@/components/orders/tracking-timeline";
import { OrderProgressCard } from "@/components/orders/order-progress-card";
import { BlockchainVerification } from "@/components/orders/blockchain-verification";

/** Nhãn trạng thái blockchain. */
function blockchainStatusLabel(status: string): string {
  switch (status) {
    case "pending": return "Đang chờ xử lý";
    case "submitting": return "Đang gửi giao dịch";
    case "confirmed": return "Đã xác nhận";
    case "failed": return "Gửi giao dịch thất bại";
    default: return "Chưa xác định";
  }
}

/** Màn hình tra cứu và hành trình. */
export function TrackingSearchPage({ publicMode = false }: { publicMode?: boolean }): React.JSX.Element {
  const router = useRouter();
  const [trackingCode, setTrackingCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  /** Xử lý khi gửi biểu mẫu. */
  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const code = trackingCode.trim().toUpperCase();
    if (!code) {
      setError("Vui lòng nhập mã vận đơn.");
      return;
    }
    setError(null);
    router.push(`${publicMode ? "/tra-cuu" : "/orders/track"}/${encodeURIComponent(code)}`);
  }

  return (
    <>
      <PageHeader heading="Theo dõi đơn hàng" subtitle="Nhập mã vận đơn để xem các mốc giao nhận đã được ghi nhận." action={<Link href={publicMode ? "/" : "/customer"} className={buttonClassName("secondary")}><ArrowLeft size={14} /> {publicMode ? "Về trang chủ" : "Về tổng quan"}</Link>} />
      <Card className="max-w-[760px]">
        <div className="flex items-start gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-md bg-dt-yellow/10 text-dt-yellow"><Search size={17} /></span><div><CardLabel>Tra cứu hành trình</CardLabel><p className="mt-1 text-[12px] text-dt-muted">Mã có dạng DH + ngày tạo + mã định danh.</p></div></div>
        <form onSubmit={handleSubmit} className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-end"><TextField label="Mã vận đơn" required value={trackingCode} onChange={(event) => setTrackingCode(event.target.value)} placeholder="Ví dụ: DH20260915A1B2C3" wrapperClassName="flex-1" error={error ?? undefined} /><Button type="submit"><Search size={14} /> Tra cứu</Button></form>
      </Card>
    </>
  );
}

/** Trang hành trình chi tiết. */
export function TrackingDetailPage({ trackingCode, publicMode = false }: { trackingCode: string; publicMode?: boolean }): React.JSX.Element {
  const searchPath = publicMode ? "/tra-cuu" : "/orders/track";
  const [result, setResult] = useState<TrackingResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** Tải hành trình đơn. */
  const loadTracking = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      setResult(await apiFetch<TrackingResult>(`/api/orders/track/${encodeURIComponent(trackingCode)}`));
    } catch (caught) {
      setError(publicMode
        ? "Không thể tải hành trình vận đơn lúc này. Vui lòng kiểm tra mã và thử lại sau."
        : caught instanceof Error ? caught.message : "Không tìm thấy hành trình đơn hàng");
    } finally {
      setLoading(false);
    }
  }, [publicMode, trackingCode]);

  useEffect(() => {
    void loadTracking();
  }, [loadTracking]);

  if (loading) return <Card><p className="text-[13px] text-dt-muted">Đang tra cứu hành trình...</p></Card>;
  if (error || !result) return <Card><p className="text-[13px] text-dt-red">{error ?? "Không có dữ liệu hành trình."}</p><Link href={searchPath} className="text-[12px] text-dt-yellow hover:underline">Tra cứu mã khác</Link></Card>;

  const currentStatus = relationValue(result.order.order_statuses);

  return (
    <>
      <PageHeader heading={`Hành trình ${result.order.tracking_code}`} subtitle={`Tạo lúc ${formatDateTime(result.order.created_at)}`} action={<Link href={searchPath} className={buttonClassName("secondary")}><ArrowLeft size={14} /> Tra cứu mã khác</Link>} />
      <section className="flex items-center justify-between gap-3 rounded-dt border border-dt-yellow/30 bg-dt-yellow/5 p-5"><div><p className="text-[10px] uppercase tracking-wide text-dt-muted">Trạng thái hiện tại</p><p className="mt-1 text-lg font-semibold">{statusLabel(result.order.order_statuses)}</p><p className="mt-1 text-[11px] text-dt-muted">Dịch vụ: {result.order.service_type}</p></div><Truck className="text-dt-yellow" size={25} /></section>
      <OrderProgressCard progress={result.progress} />
      <TrackingTimeline entries={result.timeline} />
      <Card><CardLabel>Ngày giao dự kiến</CardLabel><p className="mt-2 text-[13px] font-medium">{result.order.expected_delivery_date ? formatDateTime(result.order.expected_delivery_date) : "Chưa có dự kiến"}</p>{result.order.estimate_source === "service" && result.order.expected_delivery_date ? <p className="mt-1 text-[11px] text-dt-muted">Ước tính tham khảo theo gói dịch vụ, chưa tính tuyến thực tế.</p> : null}</Card>
      {publicMode ? (
        <BlockchainVerification
          key={result.order.tracking_code}
          trackingCode={result.order.tracking_code}
          events={result.blockchainEvents}
        />
      ) : (
        <Card>
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 text-dt-green" size={18} />
            <div>
              <CardLabel>Đối chiếu Blockchain</CardLabel>
              <p className="mt-1 text-[11px] leading-5 text-dt-muted">
                Các sự kiện đã được hệ thống liên kết với blockchain sẽ xuất hiện ở đây.
              </p>
            </div>
          </div>
          {result.blockchainEvents.length === 0 ? (
            <p className="mt-4 rounded-md bg-dt-panel2 p-3 text-[11px] text-dt-muted">
              Chưa có giao dịch blockchain được ghi cho mã này.
            </p>
          ) : (
            <div className="mt-4 space-y-2">
              {result.blockchainEvents.map((event, index) => (
                <div key={`${event.created_at}-${index}`} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dt-border bg-dt-panel2 p-3 text-[10px]">
                  <div>
                    <p className="text-dt-text">{event.event_type}</p>
                    <p className="mt-1 text-dt-muted">{blockchainStatusLabel(event.tx_status)}</p>
                  </div>
                  <span className="break-all text-dt-muted">
                    {event.transaction_hash ?? "Chưa có transaction hash"}
                    {event.block_number !== null ? ` · Khối ${event.block_number}` : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
          {currentStatus ? <p className="mt-3 text-[10px] text-dt-muted">Mã trạng thái: {currentStatus.code}</p> : null}
        </Card>
      )}
      {currentStatus?.code === OrderStatusCode.DELIVERED ? <RecipientFeedback trackingCode={result.order.tracking_code} /> : null}
    </>
  );
}
