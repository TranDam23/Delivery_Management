import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/blockchain/dispatch-pending", () => ({ validatePendingBlockchainEvent: vi.fn() }));

import { hintForReason, parseValidation } from "./pending-reasons";

describe("hintForReason", () => {
  it("gợi ý theo từng lý do chặn thường gặp", () => {
    expect(hintForReason("Blockchain event trước đó của order chưa confirmed.")).toContain("Outbox");
    expect(hintForReason("Blockchain event mục tiêu cũ hơn event đã confirmed.")).toContain("bất biến");
    expect(hintForReason("Delivery event thiếu hoặc sai chain_event_type.")).toContain("loại sự kiện");
    expect(hintForReason("Không thể xác định thứ tự nghiệp vụ vì event_time bị trùng.")).toContain("cùng thời điểm");
    expect(hintForReason("Blockchain event không liên kết hợp lệ với warehouse event.")).toContain("nhập/xuất kho");
  });

  it("trả null khi không có lý do hoặc lý do lạ", () => {
    expect(hintForReason(null)).toBeNull();
    expect(hintForReason("lỗi không biết")).toBeNull();
  });
});

describe("parseValidation", () => {
  it("nhận ra event đủ điều kiện", async () => {
    const response = new Response(JSON.stringify({ success: true, data: { status: "eligible" } }), { status: 200 });
    expect(await parseValidation(response)).toEqual({ eligible: true, httpStatus: 200, reason: null });
  });

  it("lấy thông báo lỗi khi bị chặn", async () => {
    const response = new Response(JSON.stringify({ success: false, error: "Blockchain event trước đó của order chưa confirmed." }), { status: 409 });
    expect(await parseValidation(response)).toEqual({ eligible: false, httpStatus: 409, reason: "Blockchain event trước đó của order chưa confirmed." });
  });

  it("không coi phản hồi 200 khác dạng là đủ điều kiện", async () => {
    const result = await parseValidation(new Response(JSON.stringify({ success: true, data: { status: "disabled" } }), { status: 200 }));
    expect(result.eligible).toBe(false);
  });

  it("phản hồi không phải JSON vẫn trả lý do theo mã", async () => {
    const result = await parseValidation(new Response("boom", { status: 500 }));
    expect(result).toMatchObject({ eligible: false, httpStatus: 500, reason: "Mã phản hồi 500" });
  });
});
