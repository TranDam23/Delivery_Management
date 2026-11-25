import { describe, expect, it } from "vitest";
import { codStateLabel, computeCodFee } from "./cod";

describe("computeCodFee", () => {
  it("không thu phí khi phần trăm bằng 0", () => {
    expect(computeCodFee(500_000, 0, 10_000)).toBe(0);
  });

  it("tính theo phần trăm và làm tròn", () => {
    expect(computeCodFee(1_000_000, 1.5, 0)).toBe(15_000);
    expect(computeCodFee(333_333, 1, 0)).toBe(3_333);
  });

  it("áp dụng mức tối thiểu", () => {
    expect(computeCodFee(100_000, 1, 5_000)).toBe(5_000);
  });

  it("phí không vượt quá số tiền COD", () => {
    expect(computeCodFee(3_000, 1, 5_000)).toBe(3_000);
  });
});

describe("codStateLabel", () => {
  it("đơn hoàn hoặc hủy không thu COD", () => {
    expect(codStateLabel("void", null, null, "RETURNED")).toContain("hoàn");
    expect(codStateLabel("void", null, null, "CANCELLED")).toContain("hủy");
  });

  it("phân biệt các chặng của khoản đã thu", () => {
    expect(codStateLabel("collected", null, null)).toContain("chờ shipper nộp");
    expect(codStateLabel("collected", null, "2026-11-26T00:00:00Z")).toContain("chờ đối soát");
    expect(codStateLabel("reconciled", "2026-11-26T00:00:00Z")).toBe("Đã chuyển trả người gửi");
  });
});
