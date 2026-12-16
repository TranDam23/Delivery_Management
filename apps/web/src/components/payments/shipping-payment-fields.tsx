// Chọn người trả và cách trả cước.

"use client";

import { SelectField } from "@/components/ui/field";
import type { PaymentMethodAvailability } from "@/lib/payment-accounts";
import { requiresPrepayment, type ShippingFeePayer, type ShippingPaymentMethod } from "@/lib/shipping-payment";

/** Thuộc tính của component. */
interface Props {
  payer: ShippingFeePayer;
  method: ShippingPaymentMethod;
  onPayerChange: (value: ShippingFeePayer) => void;
  onMethodChange: (value: ShippingPaymentMethod) => void;
  /** Phí dự kiến theo tuyến; null khi chưa chọn đủ địa chỉ gửi và nhận. */
  fee: number | null;
  feeNote?: string | null;
  /** Diễn giải cách tính cước (cước cơ bản, cân nặng, kích thước, khu vực). */
  feeDetail?: string | null;
  /** Lý do chưa tính được cước (thiếu khối lượng/kích thước); hiện thay cho gợi ý chọn địa chỉ. */
  feeHint?: string | null;
  /** Phương thức QR đang có tài khoản nhận tiền; bỏ trống = chỉ tiền mặt (khách vãng lai). */
  availability?: PaymentMethodAvailability;
}

/** Chọn người trả và cách trả cước. */
export function ShippingPaymentFields({ payer, method, onPayerChange, onMethodChange, fee, feeNote, feeDetail, feeHint, availability }: Props): React.JSX.Element {
  return <div className="space-y-3">
    <p className="text-xs font-semibold">Thanh toán phí vận chuyển</p>
    <SelectField label="Người trả phí" required value={payer} onChange={(event) => {
      const next = event.target.value as ShippingFeePayer;
      onPayerChange(next);
      if (next === "receiver") onMethodChange("cash");
    }}>
      <option value="sender">Người gửi trả</option>
      <option value="receiver">Người nhận trả</option>
    </SelectField>
    <SelectField label="Phương thức thanh toán" required value={method} onChange={(event) => onMethodChange(event.target.value as ShippingPaymentMethod)}>
      <option value="cash">Tiền mặt</option>
      {payer === "sender" ? <>
        <option value="vietqr" disabled={!availability?.vietqr}>VietQR{availability?.vietqr ? " — chuyển khoản ngân hàng" : " — chưa cấu hình tài khoản nhận tiền"}</option>
        <option value="momo" disabled={!availability?.momo}>MoMo{availability?.momo ? " — ví MoMo" : " — chưa cấu hình ví nhận tiền"}</option>
      </> : null}
    </SelectField>
    <div className="rounded-md border border-dt-yellow/25 bg-dt-yellow/5 p-3 text-xs text-dt-muted">
      <p>Phí vận chuyển dự kiến: {fee === null ? <strong className="text-dt-yellow">{feeNote ? "không áp dụng cho tuyến này" : feeHint ?? "chọn địa chỉ gửi và nhận để tính"}</strong> : <strong className="text-dt-yellow">{fee.toLocaleString("vi-VN")}đ</strong>} · {requiresPrepayment(payer, method) ? "trả trước bằng chuyển khoản" : payer === "sender" ? "shipper thu khi lấy hàng" : "shipper thu khi giao hàng"}.</p>
      {feeDetail ? <p className="mt-1">{feeDetail}</p> : null}
      <p className="mt-1">Tiền COD (nếu có) do người nhận trả riêng khi giao.{requiresPrepayment(payer, method) ? " Tạo đơn xong sẽ hiện mã QR; đơn chỉ được xử lý sau khi điều phối viên xác nhận đã nhận tiền." : ""}</p>
      {feeNote ? <p className="mt-1 text-dt-red">{feeNote}</p> : null}
    </div>
  </div>;
}
