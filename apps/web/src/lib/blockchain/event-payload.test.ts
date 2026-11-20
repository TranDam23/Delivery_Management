import { describe, expect, it } from "vitest";
import { hashEventPayload } from "./event-payload";

describe("hashEventPayload", () => {
  it("trả về keccak256 dạng bytes32 (0x + 64 hex)", () => {
    const { hash } = hashEventPayload({ a: 1 });
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("không phụ thuộc thứ tự key, kể cả key lồng nhau", () => {
    const one = hashEventPayload({ a: 1, b: { x: 1, y: [{ n: 1, m: 2 }] } });
    const two = hashEventPayload({ b: { y: [{ m: 2, n: 1 }], x: 1 }, a: 1 });
    expect(one.hash).toBe(two.hash);
  });

  it("đổi dữ liệu thì hash đổi", () => {
    const base = hashEventPayload({ status: "DELIVERED", note: "ok" });
    const changed = hashEventPayload({ status: "DELIVERED", note: "khác" });
    expect(base.hash).not.toBe(changed.hash);
  });

  it("coi undefined như vắng mặt nhưng giữ null", () => {
    const withUndefined = hashEventPayload({ a: 1, b: undefined });
    const without = hashEventPayload({ a: 1 });
    const withNull = hashEventPayload({ a: 1, b: null });
    expect(withUndefined.hash).toBe(without.hash);
    expect(withNull.hash).not.toBe(without.hash);
  });

  it("giữ thứ tự phần tử của mảng", () => {
    const one = hashEventPayload({ items: [1, 2] });
    const two = hashEventPayload({ items: [2, 1] });
    expect(one.hash).not.toBe(two.hash);
  });

  it("chuẩn hóa Date thành chuỗi ISO", () => {
    const date = new Date("2026-11-19T10:00:00.000Z");
    const fromDate = hashEventPayload({ at: date });
    const fromString = hashEventPayload({ at: "2026-11-19T10:00:00.000Z" });
    expect(fromDate.hash).toBe(fromString.hash);
  });

  it("payload trả về đã được sắp xếp key", () => {
    const { payload } = hashEventPayload({ b: 1, a: 2 });
    expect(Object.keys(payload as Record<string, unknown>)).toEqual(["a", "b"]);
  });
});
