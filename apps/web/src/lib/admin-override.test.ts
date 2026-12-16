import { describe, expect, it } from "vitest";
import { RoleCode } from "@delivery/shared";
import { ADMIN_OVERRIDE_MARK, checkAdminOverride, markOverrideNote } from "./admin-override";

describe("Admin ghi thay", () => {
  it("không yêu cầu lý do với vai trò khác", () => {
    expect(checkAdminOverride(RoleCode.DELIVERY_STAFF, undefined)).toEqual({ ok: true, reason: null });
    expect(checkAdminOverride(RoleCode.WAREHOUSE_STAFF, "x")).toEqual({ ok: true, reason: null });
  });

  it("từ chối Admin thiếu lý do hoặc lý do quá ngắn, quá dài", () => {
    expect(checkAdminOverride(RoleCode.ADMIN, undefined).ok).toBe(false);
    expect(checkAdminOverride(RoleCode.ADMIN, "   quá ngắn        ").ok).toBe(false);
    expect(checkAdminOverride(RoleCode.ADMIN, "a".repeat(301)).ok).toBe(false);
  });

  it("nhận lý do hợp lệ và cắt khoảng trắng", () => {
    expect(checkAdminOverride(RoleCode.ADMIN, "  Shipper bị hỏng điện thoại khi giao  "))
      .toEqual({ ok: true, reason: "Shipper bị hỏng điện thoại khi giao" });
  });

  it("chỉ đánh dấu ghi chú khi ghi thay", () => {
    expect(markOverrideNote("Khách vắng nhà", null)).toBe("Khách vắng nhà");
    expect(markOverrideNote(null, null)).toBeNull();
    expect(markOverrideNote(null, "lý do")).toBe(ADMIN_OVERRIDE_MARK);
    expect(markOverrideNote("Khách vắng nhà", "lý do")).toBe(`${ADMIN_OVERRIDE_MARK} Khách vắng nhà`);
  });
});
