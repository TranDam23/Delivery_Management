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

/** Người gửi trả bằng VietQR/MoMo thì phải trả trước; người nhận trả và tiền mặt do shipper thu. */
export function requiresPrepayment(payer: string | null | undefined, method: string | null | undefined): boolean {
  return payer === "sender" && (method === "vietqr" || method === "momo");
}

/**
 * Shipper của chặng này có phải người thu phí không. Người gửi trả: thu lúc lấy hàng, hoặc lúc trả hàng hoàn
 * (đơn người nhận trả bị hoàn cũng chuyển sang người gửi). Người nhận trả: thu lúc giao.
 */
export function shipperCollectsFee(payer: string | null | undefined, legType: string, isReturn: boolean): boolean {
  if (payer === "sender") return isReturn ? legType === "LAST_MILE" : legType === "PICKUP";
  return payer === "receiver" && legType === "LAST_MILE" && !isReturn;
}

/** Người nhận trả phí thì chỉ trả tiền mặt cho shipper. */
export const RECEIVER_CASH_ONLY_MESSAGE = "Người nhận trả phí thì chỉ thanh toán tiền mặt cho nhân viên giao hàng.";

/** Phương thức cần tài khoản nhận tiền do admin cấu hình (tiền mặt thì không). */
export function isQrPaymentMethod(method: ShippingPaymentMethod | null | undefined): method is "vietqr" | "momo" {
  return method === "vietqr" || method === "momo";
}
