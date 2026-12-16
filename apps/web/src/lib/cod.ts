/** "void": đơn không thu COD (đã hoàn về người gửi hoặc đã hủy) nên không có giao dịch thu hộ. */
export type CodState = "pending" | "collected" | "reconciled" | "void";

/** Tên trạng thái tiền thu hộ. */
export const COD_LABEL: Record<CodState, string> = {
  pending: "Chưa thu",
  collected: "Đã thu",
  reconciled: "Đã đối soát, chờ chuyển trả người gửi",
  void: "Không thu hộ (đơn hoàn/hủy)",
};

/** Nhãn khi đã chuyển tiền cho người gửi. */
export const COD_REMITTED_LABEL = "Đã chuyển trả người gửi";

/** Hình thức chuyển trả. */
export type RemitMethod = "bank_transfer" | "cash" | "other";

/** Tên tiếng Việt của hình thức chuyển trả. */
export const REMIT_METHOD_LABEL: Record<RemitMethod, string> = {
  bank_transfer: "Chuyển khoản",
  cash: "Tiền mặt",
  other: "Hình thức khác",
};

/** Phí dịch vụ thu hộ COD khấu trừ khi chuyển trả: phần trăm trên tiền COD, có mức tối thiểu; phần trăm 0 là không thu phí. */
export function computeCodFee(amount: number, percent: number, minimum: number): number {
  if (!(percent > 0)) return 0;
  const fee = Math.max(Math.round((amount * percent) / 100), Math.max(0, minimum));
  return Math.min(fee, amount);
}

/** Nhãn theo chặng: thu → nộp bưu cục → đối soát → chuyển trả người gửi. */
export function codStateLabel(state: CodState, remittedAt: string | null, handedOverAt: string | null = null, orderStatus: string | null = null): string {
  if (state === "void") {
    if (orderStatus === "CANCELLED") return "Không thu COD: đơn đã hủy";
    return "Không thu COD: đơn hoàn về người gửi";
  }
  if (state === "reconciled" && remittedAt) return COD_REMITTED_LABEL;
  if (state === "collected") return handedOverAt ? "Bưu cục đã nhận tiền, chờ đối soát" : "Đã thu, chờ shipper nộp về bưu cục";
  return COD_LABEL[state];
}

/** Một dòng trong danh sách thu hộ. */
export interface CodListItem {
  id: string;
  trackingCode: string;
  senderName: string;
  amount: number;
  orderStatus: string;
  codStatus: CodState;
  collectedAt: string | null;
  reconciledAt: string | null;
  collectedBy: string | null;
  reconciledBy: string | null;
  remittedAt: string | null;
  handedOverAt: string | null;
  /** Chứng từ chuyển trả cho người gửi (có khi đã chuyển trả). */
  remitMethod: RemitMethod | null;
  remitReference: string | null;
  remitAccount: string | null;
  remitFee: number;
  remitAmount: number | null;
}
