import { describe, expect, it } from "vitest";
import { MAX_RECEIPT_WAITS, decideDrainStep, isWaitingForReceipt } from "./worker-drain";

const base = { responseOk: true, idlePasses: 0, receiptWaits: 0, submittedTotal: 0 };

function reconciliation(overrides: { pending?: number; errors?: number; unknown?: number; missing?: number }) {
  return {
    status: "reconciliation_required",
    reconciliation: {
      summary: { confirmed: 0, failed: 0, pending: overrides.pending ?? 1, errors: overrides.errors ?? 0, unknown: overrides.unknown ?? 0 },
      submittingWithoutHash: { count: overrides.missing ?? 0, eventIds: [] },
    },
  };
}

describe("isWaitingForReceipt", () => {
  it("chỉ chờ khi có receipt đang chờ và không có lỗi", () => {
    expect(isWaitingForReceipt(reconciliation({}))).toBe(true);
    expect(isWaitingForReceipt(reconciliation({ pending: 0 }))).toBe(false);
    expect(isWaitingForReceipt(reconciliation({ errors: 1 }))).toBe(false);
    expect(isWaitingForReceipt(reconciliation({ unknown: 1 }))).toBe(false);
    expect(isWaitingForReceipt(reconciliation({ missing: 1 }))).toBe(false);
    expect(isWaitingForReceipt({ status: "idle" })).toBe(false);
  });
});

describe("decideDrainStep", () => {
  it("chờ receipt rồi chạy tiếp sau khi gửi được event", () => {
    const step = decideDrainStep({ ...base, data: { status: "processed", submitted: 1 }, idlePasses: 1, receiptWaits: 3 });
    expect(step).toEqual({ action: "wait", submitted: 1, idlePasses: 0, receiptWaits: 0 });
  });

  it("dừng khi hàng đợi trống", () => {
    expect(decideDrainStep({ ...base, data: { status: "idle" } }).action).toBe("stop");
  });

  it("dừng khi phản hồi lỗi hoặc không đọc được", () => {
    expect(decideDrainStep({ ...base, responseOk: false, data: { status: "processed", submitted: 1 } }).action).toBe("stop");
    expect(decideDrainStep({ ...base, data: null }).action).toBe("stop");
  });

  it("chờ receipt đang chờ nhưng chỉ tới giới hạn", () => {
    expect(decideDrainStep({ ...base, data: reconciliation({}) })).toMatchObject({ action: "wait", receiptWaits: 1 });
    expect(decideDrainStep({ ...base, receiptWaits: MAX_RECEIPT_WAITS, data: reconciliation({}) }).action).toBe("stop");
  });

  it("dừng ngay khi đối soát cần can thiệp, không tự gửi tiếp", () => {
    expect(decideDrainStep({ ...base, data: reconciliation({ missing: 1 }) }).action).toBe("stop");
    expect(decideDrainStep({ ...base, data: reconciliation({ errors: 2 }) }).action).toBe("stop");
  });

  it("quét lại hàng đợi một lần sau khi đã gửi được event, rồi dừng", () => {
    const first = decideDrainStep({ ...base, submittedTotal: 3, data: { status: "cursor_reset" } });
    expect(first).toMatchObject({ action: "continue", idlePasses: 1 });
    const second = decideDrainStep({ ...base, submittedTotal: 3, idlePasses: first.idlePasses, data: { status: "cursor_reset" } });
    expect(second.action).toBe("stop");
  });

  it("không quét lại nếu lượt chạy chưa gửi được event nào", () => {
    expect(decideDrainStep({ ...base, submittedTotal: 0, data: { status: "cursor_reset" } }).action).toBe("stop");
  });

  it("tiếp tục quét khi mới xét hết giới hạn ứng viên", () => {
    expect(decideDrainStep({ ...base, data: { status: "candidate_limit_reached" } }).action).toBe("continue");
  });

  it("dừng với trạng thái không xác định để cảnh báo người vận hành", () => {
    for (const status of ["integrity_rejected", "cursor_conflict", "disabled", "reconciliation_unavailable"]) {
      expect(decideDrainStep({ ...base, data: { status } }).action).toBe("stop");
    }
  });
});
