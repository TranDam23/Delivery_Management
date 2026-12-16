import { describe, expect, it } from "vitest";
import { returnBlockedReason, returnOrderFeePayer } from "./return-rules";

const base = { statusCode: "DELIVERED", deliveredAt: "2026-12-10T00:00:00.000Z", windowDays: 3, now: new Date("2026-12-12T00:00:00.000Z"), isReturnOrder: false };

describe("returnBlockedReason", () => {
  it("cho gửi yêu cầu trong thời hạn sau khi giao", () => {
    expect(returnBlockedReason(base)).toBeNull();
    expect(returnBlockedReason({ ...base, now: new Date("2026-12-13T00:00:00.000Z") })).toBeNull();
  });

  it("chặn khi quá hạn, chưa giao hoặc là đơn hoàn", () => {
    expect(returnBlockedReason({ ...base, now: new Date("2026-12-13T00:00:01.000Z") })).toContain("quá thời hạn");
    expect(returnBlockedReason({ ...base, statusCode: "DELIVERING" })).not.toBeNull();
    expect(returnBlockedReason({ ...base, deliveredAt: null })).not.toBeNull();
    expect(returnBlockedReason({ ...base, isReturnOrder: true })).not.toBeNull();
  });
});

describe("returnOrderFeePayer", () => {
  it("lỗi phía người gửi thì người gửi cũ (người nhận của đơn hoàn) trả", () => {
    expect(returnOrderFeePayer("DAMAGED")).toBe("receiver");
    expect(returnOrderFeePayer("WRONG_ITEM")).toBe("receiver");
  });

  it("người nhận đổi ý thì người nhận cũ (người gửi của đơn hoàn) trả", () => {
    expect(returnOrderFeePayer("CHANGED_MIND")).toBe("sender");
  });
});
