import { describe, expect, it, vi } from "vitest";
import type { IntegrityFinding, OrderBundle } from "@/lib/blockchain/integrity-analysis";

vi.mock("@/lib/supabase/server", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/blockchain/provider", () => ({ getBlockchainReadOnlyContract: () => ({}) }));

const { applyObservedValues, mergeFindings } = await import("@/lib/realtime-integrity");

const bundle = { order: { id: "o1", status_code: "DELIVERED", cod_amount: 100000, total_fee: 20000, sender_id: "s1" } } as unknown as OrderBundle;
const finding = (code: string, message: string) => ({ orderId: "o1", code, eventId: null, message }) as unknown as IntegrityFinding;

describe("applyObservedValues", () => {
  it("dùng giá trị của lần thay đổi dù database đã trả về như cũ", () => {
    const observed = applyObservedValues(bundle, { cod_amount: "5000", sender_id: "s1" }, "CREATED");
    expect(observed.order).toMatchObject({ status_code: "CREATED", cod_amount: 5000, total_fee: 20000 });
    expect(bundle.order.status_code).toBe("DELIVERED");
  });

  it("giữ nguyên trường mà bản ghi không gửi kèm", () => {
    expect(applyObservedValues(bundle, {}, null).order).toEqual(bundle.order);
  });
});

describe("mergeFindings", () => {
  it("không lặp cùng một chỗ lệch và ưu tiên bản quan sát được", () => {
    const merged = mergeFindings([finding("STATUS_MISMATCH", "lúc sửa")], [finding("STATUS_MISMATCH", "hiện tại"), finding("DATA_CHANGED", "khác")]);
    expect(merged.map((item) => item.message)).toEqual(["lúc sửa", "khác"]);
  });
});
