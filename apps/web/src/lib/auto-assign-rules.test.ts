import { describe, expect, it } from "vitest";
import { blockedReason, pickShipper, type ShipperCandidate } from "./auto-assign-rules";

const make = (id: string, assignedToday: number, over: Partial<ShipperCandidate> = {}): ShipperCandidate =>
  ({ id, name: id, shipperType: "BOTH", dailyLimit: 5, assignedToday, ...over });

describe("pickShipper", () => {
  it("chọn người ít đơn nhất", () => {
    expect(pickShipper([make("a", 3), make("b", 1), make("c", 2)], "LAST_MILE")?.id).toBe("b");
  });

  it("bỏ qua người đã hết slot", () => {
    expect(pickShipper([make("a", 5), make("b", 4)], "LAST_MILE")?.id).toBe("b");
  });

  it("tính cả số đơn được duyệt thêm vào giới hạn", () => {
    expect(pickShipper([make("a", 5, { dailyLimit: 7 })], "LAST_MILE")?.id).toBe("a");
  });

  it("chỉ chọn người đúng loại chặng", () => {
    const pickupOnly = make("a", 0, { shipperType: "PICKUP" });
    expect(pickShipper([pickupOnly], "LAST_MILE")).toBeNull();
    expect(pickShipper([pickupOnly], "PICKUP")?.id).toBe("a");
  });

  it("hòa số đơn thì ưu tiên người còn nhiều slot hơn", () => {
    expect(pickShipper([make("a", 2, { dailyLimit: 3 }), make("b", 2, { dailyLimit: 9 })], "LAST_MILE")?.id).toBe("b");
  });

  it("hết người nhận được thì trả null", () => {
    expect(pickShipper([make("a", 5), make("b", 5)], "LAST_MILE")).toBeNull();
    expect(pickShipper([], "LAST_MILE")).toBeNull();
  });

  it("chia đều khi phân công liên tiếp", () => {
    const pool = [make("a", 0), make("b", 0), make("c", 0)];
    const given: Record<string, number> = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 9; i += 1) {
      const picked = pickShipper(pool, "LAST_MILE")!;
      picked.assignedToday += 1;
      given[picked.id] = (given[picked.id] ?? 0) + 1;
    }
    expect(given).toEqual({ a: 3, b: 3, c: 3 });
  });
});

describe("blockedReason", () => {
  it("không có shipper đúng loại", () => {
    expect(blockedReason([make("a", 0, { shipperType: "PICKUP" })], "LAST_MILE")).toBe("NO_SHIPPER");
    expect(blockedReason([], "PICKUP")).toBe("NO_SHIPPER");
  });

  it("có shipper nhưng hết slot", () => {
    expect(blockedReason([make("a", 5)], "LAST_MILE")).toBe("NO_SLOT");
  });
});
