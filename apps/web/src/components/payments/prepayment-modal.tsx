// Hộp thoại mã QR trả phí ngay sau khi tạo đơn trả trước.

"use client";

import { useCallback, useEffect, useState } from "react";
import { ShippingPaymentPanel } from "@/components/payments/shipping-payment-panel";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { apiFetch } from "@/lib/api-client";
import { formatVnd, type OrderDetail } from "@/lib/order-ui";

/** Khung hộp thoại, dùng chung cho đơn có tài khoản và đơn khách vãng lai. */
export function PrepaymentDialog({ order, viewerRole, isCustomerParticipant, onChanged, onClose, closeLabel }: {
  order: OrderDetail; viewerRole: string | null; isCustomerParticipant: boolean;
  onChanged: () => void; onClose: () => void; closeLabel: string;
}): React.JSX.Element {
  const paid = order.shipping_payment_status === "paid";
  return <Modal
    title={paid ? "Đã xác nhận thanh toán" : "Chờ xác nhận thanh toán"}
    description={paid
      ? `Đơn ${order.tracking_code} đã được ghi nhận thanh toán và bắt đầu xử lý.`
      : `Đơn ${order.tracking_code} đã được ghi lại. Đơn chỉ được phân công và giao sau khi điều phối viên xác nhận đã nhận ${formatVnd(Number(order.total_fee) || 0)}.`}
    onClose={onClose}
    footer={<Button variant="secondary" onClick={onClose}>{closeLabel}</Button>}
  >
    <ShippingPaymentPanel order={order} viewerRole={viewerRole} isCustomerParticipant={isCustomerParticipant} onChanged={onChanged} />
  </Modal>;
}

/** Tải đơn vừa tạo rồi hiện mã QR (người dùng đã đăng nhập). */
export function PrepaymentModal({ orderId, onClose, closeLabel }: { orderId: string; onClose: () => void; closeLabel: string }): React.JSX.Element {
  const [detail, setDetail] = useState<{ order: OrderDetail; viewerRole: string | null; isCustomerParticipant: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    apiFetch<{ order: OrderDetail; viewerRole?: string | null; isCustomerParticipant?: boolean }>(`/api/orders/${encodeURIComponent(orderId)}`)
      .then((result) => setDetail({ order: result.order, viewerRole: result.viewerRole ?? null, isCustomerParticipant: Boolean(result.isCustomerParticipant) }))
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Không tải được thông tin thanh toán."));
  }, [orderId]);
  useEffect(load, [load]);

  if (!detail) return <Modal title="Chờ xác nhận thanh toán" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>{closeLabel}</Button>}>
    <p className={error ? "text-dt-red" : "text-dt-muted"}>{error ? `${error} Đơn đã được tạo, mở chi tiết đơn để xem mã QR.` : "Đang tải mã QR…"}</p>
  </Modal>;
  return <PrepaymentDialog {...detail} onChanged={load} onClose={onClose} closeLabel={closeLabel} />;
}
