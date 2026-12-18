// Màn hình chi tiết đơn.

"use client";

import { isAwaitingPaymentLabel } from "@/lib/order-ui";
import { ArrowLeft, Box, CheckCircle2, Download, MapPin, Printer, QrCode, ShieldCheck, Truck } from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button, buttonClassName } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { OrderStatusCode } from "@delivery/shared";
import { ApiError, apiFetch } from "@/lib/api-client";
import { codStateLabel, type CodState } from "@/lib/cod";
import { ShippingPaymentPanel } from "@/components/payments/shipping-payment-panel";
import { AdminOrderOperations } from "@/components/orders/admin-order-operations";
import { SHIPPING_FEE_PAYER_LABEL, SHIPPING_PAYMENT_METHOD_LABEL } from "@/lib/shipping-payment";
import {
  addressText,
  formatDateTime,
  formatVnd,
  relationValue,
  statusLabel,
  type OrderDetail,
  type OrderEvent,
} from "@/lib/order-ui";
import type { OrderProgress } from "@/lib/order-progress-types";
import { OrderModifyActions } from "@/components/orders/order-modify-actions";
import { CustomerFeedback } from "@/components/orders/customer-feedback";
import { OrderProgressCard } from "@/components/orders/order-progress-card";
import type { OrderLockInfo } from "@/lib/order-lock";
import { ReturnRequestCard } from "@/components/orders/return-request-card";
import { ReceiptConfirmation } from "@/components/orders/receipt-confirmation";

interface OrderDetailResponse {
  progress?: OrderProgress | null;
  deliveryLock?: OrderLockInfo | null;
  canConfirmReceipt?: boolean;
  receiverConfirmation?: { confirmedAt: string | null };
  order: OrderDetail;
  events: OrderEvent[];
  warehouseEvents: Array<{
    id: string;
    event_time: string;
    event_type: string;
    package_condition: string | null;
    actual_weight_kg: number | null;
    warehouse: { name: string; province: string } | Array<{ name: string; province: string }> | null;
  }>;
  viewerRole?: string;
  canModify?: boolean;
  isCustomerParticipant?: boolean;
  codTransaction: { status: CodState; amount: number; collected_at: string | null; reconciled_at: string | null; remitted_at?: string | null; handed_over_at?: string | null } | null;
}

interface QrResponse {
  trackingCode: string;
  qrDataUrl: string;
}

/** Màn hình chi tiết đơn. */
export function OrderDetailPage({ orderId, backHref = "/customer" }: { orderId: string; backHref?: string }): React.JSX.Element {
  const [result, setResult] = useState<OrderDetailResponse | null>(null);
  const [qr, setQr] = useState<QrResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingQr, setLoadingQr] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);

  /** Tải thông tin đơn. */
  const loadOrder = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      setResult(await apiFetch<OrderDetailResponse>(`/api/orders/${encodeURIComponent(orderId)}`));
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 404) setError("Không tìm thấy đơn hàng.");
      else setError(caught instanceof Error ? caught.message : "Không tải được chi tiết đơn hàng");
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  /** Tải mã QR. */
  async function loadQr(): Promise<void> {
    if (qr) return;
    setLoadingQr(true);
    setQrError(null);
    try {
      setQr(await apiFetch<QrResponse>(`/api/orders/${encodeURIComponent(orderId)}/qr`));
    } catch (caught) {
      setQrError(caught instanceof Error ? caught.message : "Không tạo được mã QR");
    } finally {
      setLoadingQr(false);
    }
  }

  if (loading) {
    return <Card><p className="text-[13px] text-dt-muted">Đang tải chi tiết đơn hàng...</p></Card>;
  }
  if (error || !result) {
    return <Card><p className="text-[13px] text-dt-red">{error ?? "Không có dữ liệu đơn hàng."}</p><Link href={backHref} className="text-[12px] text-dt-yellow hover:underline">Về tổng quan</Link></Card>;
  }

  const { order, events, warehouseEvents, codTransaction } = result;
  const sender = relationValue(order.sender);
  const receiver = relationValue(order.receiver);
  const pickupAddress = relationValue(order.pickup_address);
  const deliveryAddress = relationValue(order.delivery_address);
  const pickupWarehouse = relationValue(order.pickup_warehouse);
  const deliveryWarehouse = relationValue(order.delivery_warehouse);
  /** Dòng thời gian của đơn. */
  const timeline: OrderEvent[] = [
    { id: `created:${order.id}`, event_time: order.created_at, order_statuses: { code: OrderStatusCode.CREATED, name: "Đã tạo đơn" }, note: "Đơn hàng được tạo" },
    ...events.filter((event) => relationValue(event.order_statuses)?.code !== OrderStatusCode.CREATED),
    ...(order.cancelled_at ? [{ id: `cancelled:${order.id}`, event_time: order.cancelled_at, order_statuses: { code: OrderStatusCode.CANCELLED, name: "Đã hủy" }, note: [order.cancel_reason ? `Lý do: ${order.cancel_reason}` : null, order.refund_note ? `Hoàn phí: ${order.refund_note}` : null].filter(Boolean).join(" · ") || null }] : []),
  ].sort((a, b) => {
    const timeDifference = Date.parse(a.event_time) - Date.parse(b.event_time);
    if (timeDifference !== 0) return timeDifference;
    if (a.id?.startsWith("created:")) return -1;
    if (b.id?.startsWith("created:")) return 1;
    return (a.id ?? "").localeCompare(b.id ?? "");
  });

  return (
    <>
      <PageHeader
        heading={`Đơn hàng ${order.tracking_code}`}
        subtitle={`Tạo lúc ${formatDateTime(order.created_at)}`}
        action={<Link href={backHref} className={buttonClassName("secondary")}><ArrowLeft size={14} /> Về tổng quan</Link>}
      />

      <section className="flex flex-col gap-4 rounded-dt border border-dt-yellow/30 bg-dt-yellow/5 p-5 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-dt-yellow text-dt-bg"><PackageIcon /></span><div><p className="text-[11px] uppercase tracking-wide text-dt-muted">Trạng thái hiện tại</p><p className="mt-1 text-lg font-semibold">{statusLabel(order.order_statuses)}</p>{isAwaitingPaymentLabel(order) ? <span className="mt-1 block w-fit rounded-full border border-dt-yellow/40 px-2 py-0.5 text-[10px] text-dt-yellow">Chờ xác nhận thanh toán</span> : null}<p className="mt-1 text-[11px] text-dt-muted">Dịch vụ: {order.service_type}</p></div></div>
        <div className="flex flex-wrap items-center justify-end gap-2"><Link href={`/orders/track/${encodeURIComponent(order.tracking_code)}`} className={buttonClassName("secondary")}><Truck size={14} /> Xem hành trình và phản hồi</Link><Link href={`/orders/${encodeURIComponent(order.id)}/invoice`} className={buttonClassName("secondary")}><Printer size={14} /> Hóa đơn</Link><Button onClick={() => void loadQr()} disabled={loadingQr}><QrCode size={14} />{loadingQr ? "Đang tạo QR..." : "Hiện QR"}</Button>{result.canModify ? <OrderModifyActions order={order} statusCode={relationValue(order.order_statuses)?.code ?? null} receiverPhone={deliveryAddress?.phone ?? receiver?.phone ?? ""} onChanged={() => void loadOrder()} /> : null}</div>
      </section>

      {result.deliveryLock ? <p role="alert" className={`rounded-dt border px-4 py-3 text-[12px] ${result.deliveryLock.state === "locked" ? "border-dt-red/50 bg-dt-red/15 text-red-200" : "border-dt-yellow/40 bg-dt-yellow/10 text-dt-yellow"}`}>
        {result.deliveryLock.state === "locked"
          ? `Đơn đã bị khóa do quá hạn giao (hạn ${new Date(result.deliveryLock.dueAt).toLocaleString("vi-VN")}). Tạm dừng phân công và giao hàng cho tới khi được mở khóa.`
          : `Đơn đã quá hạn giao (hạn ${new Date(result.deliveryLock.dueAt).toLocaleString("vi-VN")})${result.deliveryLock.lockDueAt ? `, sẽ bị khóa lúc ${new Date(result.deliveryLock.lockDueAt).toLocaleString("vi-VN")} nếu chưa giao.` : "."}`}
      </p> : null}

      {result.canConfirmReceipt && relationValue(order.order_statuses)?.code === OrderStatusCode.DELIVERED
        ? <ReceiptConfirmation orderId={order.id} confirmedAt={result.receiverConfirmation?.confirmedAt ?? null} onConfirmed={() => void loadOrder()} />
        : null}

      <ReturnRequestCard orderId={order.id} />

      <OrderProgressCard progress={result.progress} />

      {qrError ? <p className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{qrError}</p> : null}
      {qr ? <Card className="items-center"><CardLabel>QR vận đơn</CardLabel><Image src={qr.qrDataUrl} alt={`QR của ${qr.trackingCode}`} width={208} height={208} unoptimized className="h-52 w-52 rounded-md bg-white p-2" /><a href={qr.qrDataUrl} download={`${qr.trackingCode}.png`} className="inline-flex items-center gap-2 text-[11px] text-dt-yellow hover:underline"><Download size={13} /> Tải QR xuống</a></Card> : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card><CardLabel>Người gửi</CardLabel><p className="text-sm font-semibold">{sender?.name ?? "—"}</p><p className="text-[12px] text-dt-muted">{sender?.phone ?? "—"}</p><div className="mt-2 flex items-start gap-2 text-[11px] leading-5 text-dt-muted"><MapPin size={14} className="mt-0.5 shrink-0 text-dt-yellow" />{addressText(pickupAddress)}</div></Card>
        <Card><CardLabel>Người nhận</CardLabel><p className="text-sm font-semibold">{receiver?.name ?? "—"}</p><p className="text-[12px] text-dt-muted">{deliveryAddress?.phone ?? receiver?.phone ?? "—"}</p><div className="mt-2 flex items-start gap-2 text-[11px] leading-5 text-dt-muted"><MapPin size={14} className="mt-0.5 shrink-0 text-sky-300" />{addressText(deliveryAddress)}</div></Card>
      </div>

      <Card className="border-sky-400/25 bg-sky-400/5"><div className="flex items-center gap-3"><MapPin className="text-sky-300" size={18} /><div><CardLabel>Kho được phân tự động</CardLabel><p className="mt-1 text-[11px] text-dt-muted">Kho con được chọn theo xã/phường, quận/huyện và tỉnh/thành phố của địa chỉ.</p></div></div><div className="mt-4 grid gap-3 text-[11px] md:grid-cols-2"><div><p className="text-dt-muted">Kho lấy hàng</p><p className="mt-1 font-medium text-sky-200">{pickupWarehouse ? `${pickupWarehouse.code} · ${pickupWarehouse.name}` : "Chưa xác định"}</p><p className="mt-1 text-dt-muted">{pickupWarehouse ? [pickupWarehouse.ward, pickupWarehouse.district, pickupWarehouse.province].filter(Boolean).join(", ") : "Điều phối viên sẽ kiểm tra khi lập tuyến."}</p></div><div><p className="text-dt-muted">Kho giao cuối</p><p className="mt-1 font-medium text-sky-200">{deliveryWarehouse ? `${deliveryWarehouse.code} · ${deliveryWarehouse.name}` : "Chưa xác định"}</p><p className="mt-1 text-dt-muted">{deliveryWarehouse ? [deliveryWarehouse.ward, deliveryWarehouse.district, deliveryWarehouse.province].filter(Boolean).join(", ") : "Điều phối viên sẽ kiểm tra khi lập tuyến."}</p></div></div></Card>
      {result.viewerRole === "ADMIN" ? <AdminOrderOperations orderId={orderId} codAmount={Number(order.cod_amount)} onChanged={() => void loadOrder()} /> : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(300px,0.75fr)]">
        <Card><div className="flex items-center justify-between gap-3"><div><CardLabel>Hàng hóa</CardLabel><p className="mt-1 text-[11px] text-dt-muted">{order.order_items.length} mặt hàng</p></div><Box className="text-dt-yellow" size={18} /></div><div className="mt-2 overflow-x-auto"><table className="w-full min-w-[680px] text-left text-[11px]"><thead className="border-b border-dt-border text-[10px] uppercase tracking-wide text-dt-muted"><tr><th className="py-2 font-medium">Tên hàng</th><th className="py-2 font-medium">Loại</th><th className="py-2 text-right font-medium">SL</th><th className="py-2 text-right font-medium">Khối lượng</th><th className="py-2 text-right font-medium">Khai giá</th><th className="py-2 font-medium">Ghi chú</th></tr></thead><tbody>{order.order_items.map((item) => <tr key={item.id} className="border-b border-dt-border/70 last:border-0"><td className="py-3">{item.item_name}</td><td className="py-3 text-dt-muted">{item.item_type ?? "—"}</td><td className="py-3 text-right">{item.quantity}</td><td className="py-3 text-right text-dt-muted">{item.weight ? `${item.weight} kg` : "—"}</td><td className="py-3 text-right text-dt-muted">{item.declared_value !== null ? formatVnd(Number(item.declared_value)) : "—"}</td><td className="max-w-[220px] py-3 text-dt-muted">{item.note ?? "—"}</td></tr>)}</tbody></table></div>{order.note ? <p className="mt-4 rounded-md bg-dt-panel2 p-3 text-[11px] leading-5 text-dt-muted"><strong className="text-dt-text">Ghi chú:</strong> {order.note}</p> : null}</Card>
        <Card><CardLabel>Thanh toán & COD</CardLabel><div className="space-y-3 text-[12px]"><div className="flex justify-between gap-3"><span className="text-dt-muted">Phí giao hàng (riêng)</span><span>{formatVnd(Number(order.total_fee) || 0)}</span></div><p>Người trả phí: {order.shipping_fee_payer ? SHIPPING_FEE_PAYER_LABEL[order.shipping_fee_payer] : "Đơn cũ chưa ghi nhận"}</p><p>Phương thức: {order.shipping_payment_method ? SHIPPING_PAYMENT_METHOD_LABEL[order.shipping_payment_method] : "Chưa ghi nhận"}</p><p>Trạng thái phí: {order.shipping_payment_status === "paid" ? "Đã xác nhận thanh toán" : "Chưa xác nhận thanh toán"}</p><ShippingPaymentPanel order={order} viewerRole={result.viewerRole ?? null} isCustomerParticipant={Boolean(result.isCustomerParticipant)} onChanged={() => void loadOrder()} />{(relationValue(order.order_statuses)?.code === OrderStatusCode.RETURNING || relationValue(order.order_statuses)?.code === OrderStatusCode.RETURNED) ? <div className="space-y-1 rounded-md border border-orange-400/30 bg-orange-400/5 p-3"><div className="flex justify-between gap-3"><span className="text-dt-muted">Phí hoàn hàng (bằng phí giao)</span><span className="text-dt-yellow">{formatVnd(Number(order.return_fee) || 0)}</span></div><p className="text-dt-muted">{Number(order.return_fee) > 0 ? "Thu của người gửi bằng tiền mặt khi shipper trả hàng về." : "Được miễn (hàng hư hỏng do vận chuyển, công ty chịu)."}{order.outbound_fee_paid_at ? ` Phí giao đã trả lúc ${formatDateTime(order.outbound_fee_paid_at)}.` : ""}</p><p className="text-dt-muted">Đơn hoàn không thu COD: người nhận chưa trả nên COD thu hộ = 0đ.</p></div> : null}<div className="flex justify-between gap-3 border-t border-dt-border pt-3"><span className="text-dt-muted">COD phải thu hộ (tách riêng)</span><span className="text-dt-yellow">{formatVnd(Number(order.cod_amount) || 0)}</span></div>{Number(order.cod_amount) > 0 ? <><p>Trạng thái COD: {codStateLabel(codTransaction?.status ?? "pending", codTransaction?.remitted_at ?? null, codTransaction?.handed_over_at ?? null)}</p>{codTransaction?.collected_at ? <p className="text-dt-muted">Thu lúc {formatDateTime(codTransaction.collected_at)} · Số tiền ghi nhận: {formatVnd(Number(codTransaction.amount))}</p> : null}{codTransaction?.reconciled_at ? <p className="text-dt-muted">Đối soát lúc {formatDateTime(codTransaction.reconciled_at)}</p> : null}{codTransaction?.remitted_at ? <p className="text-dt-muted">Đã chuyển trả người gửi lúc {formatDateTime(codTransaction.remitted_at)}.</p> : <p className="text-dt-muted">Đối soát chưa có nghĩa là đã chuyển trả tiền cho người gửi.</p>}</> : <p className="text-dt-muted">Đơn này không thu hộ COD.</p>}</div><div className="mt-4 flex items-start gap-2 rounded-md border border-dt-green/20 bg-dt-green/5 p-3 text-[10px] leading-4 text-dt-muted"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-dt-green" />Thông tin đơn hàng được kiểm soát theo quyền của tài khoản.</div></Card>
      </div>

      <Card><div className="flex items-center gap-3"><Truck className="text-dt-yellow" size={18} /><div><CardLabel>Hành trình đơn hàng</CardLabel><p className="mt-1 text-[11px] text-dt-muted">Các mốc trạng thái đã ghi nhận</p></div></div><div className="mt-4 space-y-0">{timeline.map((event, index) => <div key={`${event.event_time}-${index}`} className="flex gap-3"><div className="flex w-5 shrink-0 flex-col items-center"><span className={`mt-1 flex h-5 w-5 items-center justify-center rounded-full ${index === timeline.length - 1 ? "bg-dt-yellow text-dt-bg" : "border border-dt-green/40 text-dt-green"}`}><CheckCircle2 size={12} /></span>{index < timeline.length - 1 ? <span className="h-full min-h-8 w-px bg-dt-border" /> : null}</div><div className="pb-5"><p className="text-[12px] font-medium">{statusLabel(event.order_statuses)}</p><p className="mt-1 text-[10px] text-dt-muted">{formatDateTime(event.event_time)}{event.note ? ` · ${event.note}` : ""}</p>{event.image_url ? <a href={event.image_url} target="_blank" rel="noreferrer" className="mt-2 block w-fit" aria-label="Xem ảnh minh chứng"><Image src={event.image_url} alt="Ảnh minh chứng" width={120} height={90} unoptimized className="h-[90px] w-[120px] rounded-md border border-dt-border object-cover" /></a> : null}</div></div>)}</div></Card>
      {result.isCustomerParticipant ? <CustomerFeedback orderId={orderId} /> : null}
      <Card><CardLabel>Sự kiện tại kho</CardLabel>{warehouseEvents.length === 0 ? <p className="mt-2 text-[11px] text-dt-muted">Chưa có sự kiện tại kho.</p> : <div className="mt-3 space-y-3">{warehouseEvents.map((event) => { const warehouse = relationValue(event.warehouse); return <div key={event.id} className="border-b border-dt-border/70 pb-3 last:border-0 last:pb-0"><p className="text-[12px] font-medium">{event.event_type === "INBOUND" ? "Nhập kho" : event.event_type === "OUTBOUND" ? "Xuất kho" : event.event_type}</p><p className="mt-1 text-[10px] text-dt-muted">{formatDateTime(event.event_time)}{warehouse ? ` · ${warehouse.name}, ${warehouse.province}` : ""}</p>{event.package_condition ? <p className="mt-1 text-[10px] text-dt-muted">Tình trạng kiện: {event.package_condition === "INTACT" ? "Nguyên vẹn" : event.package_condition === "DAMAGED" ? "Hư hỏng" : event.package_condition}</p> : null}{event.actual_weight_kg !== null ? <p className="mt-1 text-[10px] text-dt-muted">Khối lượng thực tế: {event.actual_weight_kg} kg</p> : null}</div>; })}</div>}</Card>
    </>
  );
}

/** Biểu tượng kiện hàng. */
function PackageIcon(): React.JSX.Element {
  return <Box size={19} />;
}
