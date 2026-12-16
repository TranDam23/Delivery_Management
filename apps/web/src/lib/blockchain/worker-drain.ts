// Quy tắc quyết định worker chạy tiếp, chờ receipt hay dừng.

/** Số lần tối đa chờ receipt trong một lượt chạy. */
export const MAX_RECEIPT_WAITS = 5;

/** Kiểm tra giá trị là object thường. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Có receipt đang chờ đối soát nhưng không có lỗi, trạng thái bất định hay event submitting thiếu hash. */
export function isWaitingForReceipt(data: Record<string, unknown>): boolean {
  const reconciliation = data.reconciliation;
  if (!isRecord(reconciliation) || !isRecord(reconciliation.summary)) return false;
  const summary = reconciliation.summary;
  const missingHash = isRecord(reconciliation.submittingWithoutHash)
    ? reconciliation.submittingWithoutHash.count
    : 0;
  return typeof summary.pending === "number" && summary.pending > 0
    && summary.errors === 0
    && summary.unknown === 0
    && missingHash === 0;
}

/** Kết quả của lượt vừa chạy và các bộ đếm tích lũy. */
export interface DrainStepInput {
  responseOk: boolean;
  data: Record<string, unknown> | null;
  idlePasses: number;
  receiptWaits: number;
  submittedTotal: number;
}

/** Quyết định cho bước kế tiếp. */
export interface DrainStep {
  /** `wait` chờ receipt rồi chạy lượt tiếp; `continue` chạy lượt tiếp ngay; `stop` dừng. */
  action: "continue" | "wait" | "stop";
  /** Số event được gửi trong lượt vừa rồi. */
  submitted: number;
  idlePasses: number;
  receiptWaits: number;
}

/**
 * Quyết định bước kế tiếp của worker sau một lượt xử lý. Hàm thuần để kiểm thử được các nhánh
 * dừng: lỗi hạ tầng, hàng đợi trống, đối soát cần can thiệp hoặc đã quét lại mà không có tiến triển.
 */
export function decideDrainStep(input: DrainStepInput): DrainStep {
  const { data, responseOk } = input;
  const status = typeof data?.status === "string" ? data.status : null;
  /** Trả về quyết định dừng, giữ nguyên các bộ đếm. */
  const stop = (): DrainStep => ({ action: "stop", submitted: 0, idlePasses: input.idlePasses, receiptWaits: input.receiptWaits });
  if (!responseOk || !data || status === null) return stop();

  const submitted = typeof data.submitted === "number" ? data.submitted : 0;
  if (submitted > 0) return { action: "wait", submitted, idlePasses: 0, receiptWaits: 0 };

  if (status === "reconciliation_required") {
    if (!isWaitingForReceipt(data) || input.receiptWaits >= MAX_RECEIPT_WAITS) return stop();
    return { action: "wait", submitted: 0, idlePasses: input.idlePasses, receiptWaits: input.receiptWaits + 1 };
  }
  if (status === "candidate_limit_reached") {
    return { action: "continue", submitted: 0, idlePasses: input.idlePasses, receiptWaits: input.receiptWaits };
  }
  if (status === "cursor_reset" || status === "processed") {
    // Đã quét hết hàng đợi. Chỉ quét lại một lần, và chỉ khi lượt chạy này đã gửi được event
    // (event vừa confirmed có thể mở khóa event kế tiếp của cùng đơn).
    const idlePasses = input.idlePasses + 1;
    if (idlePasses >= 2 || input.submittedTotal === 0) return { action: "stop", submitted: 0, idlePasses, receiptWaits: input.receiptWaits };
    return { action: "continue", submitted: 0, idlePasses, receiptWaits: input.receiptWaits };
  }
  return stop();
}
