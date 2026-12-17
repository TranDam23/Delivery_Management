import { describe, expect, it } from "vitest";
import { capacityCeilingError, vietnamDateString, workDateError } from "./capacity-request-rules";

describe("vietnamDateString", () => {
  it("tính ngày theo giờ Việt Nam", () => {
    // 20:00 UTC ngày 10 = 03:00 ngày 11 giờ Việt Nam.
    expect(vietnamDateString(new Date("2026-12-10T20:00:00Z"))).toBe("2026-12-11");
    expect(vietnamDateString(new Date("2026-12-10T10:00:00Z"))).toBe("2026-12-10");
  });
});

describe("workDateError", () => {
  const now = new Date("2026-12-17T03:00:00Z");
  it("cho phép hôm nay và các ngày tới trong 7 ngày", () => {
    expect(workDateError("2026-12-17", now)).toBeNull();
    expect(workDateError("2026-12-24", now)).toBeNull();
  });
  it("từ chối ngày đã qua, quá xa hoặc sai định dạng", () => {
    expect(workDateError("2026-12-16", now)).toContain("đã qua");
    expect(workDateError("2026-12-25", now)).toContain("tối đa");
    expect(workDateError("17/12/2026", now)).toBe("Ngày không hợp lệ.");
    expect(workDateError("2026-13-45", now)).toBe("Ngày không hợp lệ.");
  });
});

describe("capacityCeilingError", () => {
  it("chấp nhận khi tổng không vượt trần 500", () => {
    expect(capacityCeilingError(20, 0, 10)).toBeNull();
    expect(capacityCeilingError(400, 50, 50)).toBeNull();
  });
  it("từ chối và nêu số đơn còn được xin", () => {
    expect(capacityCeilingError(450, 40, 20)).toContain("tối đa 10 đơn");
    expect(capacityCeilingError(500, 0, 1)).toContain("tối đa 0 đơn");
  });
});
