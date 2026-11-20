import { describe, expect, it } from "vitest";
import { onChainEventIdFromDatabaseUuid } from "./record-event";

describe("onChainEventIdFromDatabaseUuid", () => {
  const uuid = "123e4567-e89b-42d3-a456-426614174000";

  it("đổi UUID thành bytes32 xác định, đệm số 0 phía trước", () => {
    expect(onChainEventIdFromDatabaseUuid(uuid)).toBe(
      "0x00000000000000000000000000000000123e4567e89b42d3a456426614174000",
    );
  });

  it("cùng UUID luôn ra cùng ID, để retry không ghi trùng", () => {
    expect(onChainEventIdFromDatabaseUuid(uuid)).toBe(onChainEventIdFromDatabaseUuid(uuid));
  });

  it("không phân biệt hoa/thường ở đầu vào hợp lệ", () => {
    expect(onChainEventIdFromDatabaseUuid(uuid.toUpperCase()).toLowerCase()).toBe(
      onChainEventIdFromDatabaseUuid(uuid).toLowerCase(),
    );
  });

  it.each(["", "not-a-uuid", "123e4567e89b42d3a456426614174000", `${uuid}0`])(
    "từ chối giá trị không phải UUID chuẩn: %j",
    (value) => {
      expect(() => onChainEventIdFromDatabaseUuid(value)).toThrow(TypeError);
    },
  );
});
