import { describe, expect, it } from "vitest";
import { responsibleRoleFor, stageForShipperReport } from "./damage-rules";

describe("responsibleRoleFor", () => {
  it("người giao hàng tới kho chịu trách nhiệm khi kho phát hiện hư hỏng", () => {
    expect(responsibleRoleFor("WAREHOUSE_INBOUND")).toBe("DELIVERY_STAFF");
  });
  it("nhân viên kho cuối chịu trách nhiệm khi shipper phát hiện trước lúc nhận hàng", () => {
    expect(responsibleRoleFor("PRE_PICKUP_HANDOVER")).toBe("WAREHOUSE_STAFF");
  });
  it("shipper chịu trách nhiệm khi đã nhận hàng hoặc người nhận báo sau khi giao", () => {
    expect(responsibleRoleFor("IN_DELIVERY")).toBe("DELIVERY_STAFF");
    expect(responsibleRoleFor("RECEIVER_REPORT")).toBe("DELIVERY_STAFF");
  });
});

describe("stageForShipperReport", () => {
  it("chưa nhận hàng từ kho thì thuộc khâu kho", () => {
    expect(stageForShipperReport(false)).toBe("PRE_PICKUP_HANDOVER");
  });
  it("đã nhận hàng thì shipper là người giữ hàng", () => {
    expect(stageForShipperReport(true)).toBe("IN_DELIVERY");
  });
});
