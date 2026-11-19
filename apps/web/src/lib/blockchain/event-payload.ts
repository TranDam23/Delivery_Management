import { keccak256, toUtf8Bytes } from "ethers";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

function canonicalize(value: unknown): JsonValue {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const result: Record<string, JsonValue> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const item = (value as Record<string, unknown>)[key];
      if (item !== undefined) result[key] = canonicalize(item);
    }
    return result;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") return value;
  return String(value);
}

/**
 * Chuẩn hóa payload (sắp xếp key đệ quy, bỏ undefined) rồi băm keccak256.
 * JSON.stringify thường phụ thuộc thứ tự key nên cùng một dữ liệu có thể ra
 * hai hash khác nhau và làm bước xác minh báo sai.
 */
export function hashEventPayload(payload: Record<string, unknown>): { payload: JsonValue; hash: string } {
  const normalized = canonicalize(payload);
  return { payload: normalized, hash: keccak256(toUtf8Bytes(JSON.stringify(normalized))) };
}
