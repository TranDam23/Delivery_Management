// Người trả cước và hình thức trả.

import { z } from "zod";

/** Phí vận chuyển; không bao gồm khoản COD thu hộ tiền hàng. */
export const shippingFeePayerSchema = z.enum(["sender", "receiver"]);
/** Các hình thức trả hợp lệ. */
export const shippingPaymentMethodSchema = z.enum(["cash", "vietqr", "momo"]);
/** Người trả cước. */
export type ShippingFeePayer = z.infer<typeof shippingFeePayerSchema>;
/** Hình thức trả. */
export type ShippingPaymentMethod = z.infer<typeof shippingPaymentMethodSchema>;

/** Tên tiếng Việt của người trả. */
export const SHIPPING_FEE_PAYER_LABEL: Record<ShippingFeePayer, string> = {
  sender: "Người gửi trả",
  receiver: "Người nhận trả",
};
/** Tên tiếng Việt của hình thức trả. */
export const SHIPPING_PAYMENT_METHOD_LABEL: Record<ShippingPaymentMethod, string> = {
  cash: "Tiền mặt",
  vietqr: "VietQR",
  momo: "MoMo",
};

/** Phương thức cần tài khoản nhận tiền do admin cấu hình (tiền mặt thì không). */
export function isQrPaymentMethod(method: ShippingPaymentMethod | null | undefined): method is "vietqr" | "momo" {
  return method === "vietqr" || method === "momo";
}
