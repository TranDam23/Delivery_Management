import { describe, expect, it } from "vitest";
import { SETTING_DEFINITIONS, findSettingDefinition, validateSettingValue } from "./system-settings";

describe("validateSettingValue", () => {
  const stuck = findSettingDefinition("STUCK_STATUS_HOURS")!;
  const fee = findSettingDefinition("COD_FEE_PERCENT")!;

  it("chấp nhận giá trị trong khoảng cho phép", () => {
    expect(validateSettingValue(stuck, 24)).toBeNull();
    expect(validateSettingValue(fee, 1.5)).toBeNull();
  });

  it("từ chối giá trị ngoài khoảng hoặc không phải số", () => {
    expect(validateSettingValue(stuck, 0)).toMatch(/từ 1 đến 720/);
    expect(validateSettingValue(stuck, 100000)).not.toBeNull();
    expect(validateSettingValue(stuck, Number.NaN)).not.toBeNull();
  });

  it("thông số số nguyên không nhận số lẻ", () => {
    expect(validateSettingValue(stuck, 1.5)).toMatch(/số nguyên/);
  });

  it("mỗi khóa là duy nhất và mặc định nằm trong khoảng cho phép", () => {
    const keys = SETTING_DEFINITIONS.map((definition) => definition.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const definition of SETTING_DEFINITIONS) expect(validateSettingValue(definition, definition.fallback)).toBeNull();
  });
});
