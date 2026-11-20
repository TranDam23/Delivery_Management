import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRICING_CONFIG,
  calculateShippingFee,
  chargeableWeight,
  isServiceAvailable,
} from "./shipping-fee";
import { codStateLabel } from "./cod";

describe("chargeableWeight", () => {
  it("lấy cân nặng thực khi lớn hơn cân quy đổi thể tích", () => {
    expect(chargeableWeight({ weight: 5, length: 10, width: 10, height: 10 })).toBe(5);
  });

  it("lấy cân quy đổi thể tích khi kiện cồng kềnh", () => {
    // 60 x 50 x 40 / 6000 = 20 kg
    expect(chargeableWeight({ weight: 1, length: 60, width: 50, height: 40 })).toBe(20);
  });

  it("chỉ dùng cân thực khi thiếu kích thước", () => {
    expect(chargeableWeight({ weight: 2 })).toBe(2);
  });
});

describe("isServiceAvailable", () => {
  it("giao trong ngày chỉ áp dụng nội tỉnh", () => {
    expect(isServiceAvailable("same_day", "same_province", DEFAULT_PRICING_CONFIG)).toBe(true);
    expect(isServiceAvailable("same_day", "inter_region", DEFAULT_PRICING_CONFIG)).toBe(false);
    expect(isServiceAvailable("standard", "inter_region", DEFAULT_PRICING_CONFIG)).toBe(true);
  });
});

describe("calculateShippingFee", () => {
  it("kiện trong bậc cân đầu chỉ tính cước cơ bản", () => {
    const fee = calculateShippingFee("standard", [{ weight: 0.5, quantity: 1 }], "same_province", DEFAULT_PRICING_CONFIG);
    expect(fee).toBe(DEFAULT_PRICING_CONFIG.tariffs.standard.same_province!.base);
  });

  it("tuyến xa và dịch vụ nhanh đắt hơn nội tỉnh tiêu chuẩn", () => {
    const items = [{ weight: 1, quantity: 1 }];
    const near = calculateShippingFee("standard", items, "same_province", DEFAULT_PRICING_CONFIG);
    const far = calculateShippingFee("standard", items, "inter_region", DEFAULT_PRICING_CONFIG);
    const express = calculateShippingFee("express", items, "same_province", DEFAULT_PRICING_CONFIG);
    expect(far).toBeGreaterThan(near);
    expect(express).toBeGreaterThan(near);
  });

  it("nặng hơn thì phí không giảm", () => {
    const light = calculateShippingFee("standard", [{ weight: 1, quantity: 1 }], "same_region", DEFAULT_PRICING_CONFIG);
    const heavy = calculateShippingFee("standard", [{ weight: 8, quantity: 1 }], "same_region", DEFAULT_PRICING_CONFIG);
    expect(heavy).toBeGreaterThanOrEqual(light);
  });

  it("trả 0 khi dịch vụ không có bảng giá cho tuyến", () => {
    expect(calculateShippingFee("same_day", [{ weight: 1, quantity: 1 }], "inter_region", DEFAULT_PRICING_CONFIG)).toBe(0);
  });
});

describe("codStateLabel", () => {
  it("phân biệt các chặng thu, nộp về bưu cục, đối soát và chuyển trả", () => {
    expect(codStateLabel("pending", null)).toBe("Chưa thu");
    expect(codStateLabel("collected", null)).toContain("chờ shipper nộp");
    expect(codStateLabel("collected", null, "2026-11-20T01:00:00Z")).toContain("Bưu cục đã nhận tiền");
    expect(codStateLabel("reconciled", null)).toContain("chờ chuyển trả");
    expect(codStateLabel("reconciled", "2026-11-21T01:00:00Z")).toBe("Đã chuyển trả người gửi");
  });
});
