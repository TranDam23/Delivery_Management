import { beforeEach, describe, expect, it, vi } from "vitest";

const materialize = vi.fn();
let queryResult: { data: unknown; error: { message: string } | null; count: number | null };

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServiceClient: () => {
    const builder: Record<string, unknown> = {};
    for (const method of ["select", "eq", "is", "not", "order", "limit"]) builder[method] = () => builder;
    builder.then = (resolve: (value: unknown) => unknown) => resolve(queryResult);
    return { from: () => builder };
  },
}));
vi.mock("@/lib/blockchain/queue-event", () => ({ materializeDeliveryEventOutbox: (...args: unknown[]) => materialize(...args) }));

import { applyMissingHashes, previewMissingHashes } from "./materialize-missing-hashes";
import { hintForReason } from "./pending-reasons";

const rows = [
  { id: "e1", delivery_event_id: "d1", event_type: "PICKED_UP", created_at: "2026-11-17T09:50:06Z", orders: { tracking_code: "DH2026111764020E" } },
  { id: "e2", delivery_event_id: "d2", event_type: "DELIVERED", created_at: "2026-11-17T10:43:52Z", orders: [{ tracking_code: "DH2026111764020E" }] },
  { id: "e3", delivery_event_id: null, event_type: "IN_WAREHOUSE", created_at: "2026-11-17T10:00:00Z", orders: null },
];

describe("materialize-missing-hashes", () => {
  beforeEach(() => {
    materialize.mockReset();
    queryResult = { data: rows, error: null, count: 3 };
  });

  it("chỉ liệt kê event có liên kết giao nhận", async () => {
    const preview = await previewMissingHashes();
    expect(preview.items.map((item) => item.eventId)).toEqual(["e1", "e2"]);
    expect(preview.items[0]).toMatchObject({ deliveryEventId: "d1", trackingCode: "DH2026111764020E", eventLabel: "Lấy hàng" });
    expect(preview.total).toBe(3);
  });

  it("tính hash cho từng event bằng bước materialize có sẵn và đếm kết quả", async () => {
    materialize.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const result = await applyMissingHashes();
    expect(materialize).toHaveBeenNthCalledWith(1, "d1");
    expect(materialize).toHaveBeenNthCalledWith(2, "d2");
    expect(result).toMatchObject({ materialized: 1, failed: 0 });
    expect(result.results.map((item) => item.outcome)).toEqual(["materialized", "skipped"]);
  });

  it("một event lỗi không làm dừng các event còn lại", async () => {
    materialize.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(true);
    const result = await applyMissingHashes();
    expect(result).toMatchObject({ materialized: 1, failed: 1 });
    expect(result.results.map((item) => item.outcome)).toEqual(["failed", "materialized"]);
  });

  it("báo lỗi khi không đọc được danh sách", async () => {
    queryResult = { data: null, error: { message: "db down" }, count: null };
    await expect(previewMissingHashes()).rejects.toThrow("db down");
  });

  it("gợi ý đúng hướng xử lý cho lý do thiếu hash", () => {
    expect(hintForReason("Blockchain event thiếu event_data_hash hợp lệ.")).toContain("Hoàn thiện hash");
  });
});
