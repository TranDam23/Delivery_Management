import { describe, expect, it } from "vitest";
import { RoleCode } from "@delivery/shared";
import { opsChannelTopic } from "./use-ops-realtime";

describe("opsChannelTopic", () => {
  it("shipper chỉ nghe kênh riêng của mình", () => {
    expect(opsChannelTopic(RoleCode.DELIVERY_STAFF, "11111111-2222-4333-8444-555555555555"))
      .toBe("ops:user:11111111-2222-4333-8444-555555555555");
  });

  it("điều phối, nhân viên kho và admin nghe kênh chung", () => {
    for (const role of [RoleCode.DISPATCHER, RoleCode.WAREHOUSE_STAFF, RoleCode.ADMIN]) {
      expect(opsChannelTopic(role, "any-user")).toBe("ops:all");
    }
  });

  it("kênh của shipper khác nhau theo từng tài khoản", () => {
    expect(opsChannelTopic(RoleCode.DELIVERY_STAFF, "a")).not.toBe(opsChannelTopic(RoleCode.DELIVERY_STAFF, "b"));
  });
});
