import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ getSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/blockchain/dispatch-pending", () => ({ validatePendingBlockchainEvent: vi.fn() }));

import { isLateBlockReason } from "./late-anchor";

describe("isLateBlockReason", () => {
  it("chỉ nhận lý do bị chặn vì mốc muộn hơn đã lên chain", () => {
    expect(isLateBlockReason("Blockchain event mục tiêu cũ hơn event đã confirmed.")).toBe(true);
  });

  it("không nhận các lý do chặn khác để không vô tình bỏ qua kiểm tra khác", () => {
    expect(isLateBlockReason("Blockchain event trước đó của order chưa confirmed.")).toBe(false);
    expect(isLateBlockReason("Delivery event thiếu hoặc sai chain_event_type.")).toBe(false);
    expect(isLateBlockReason("Không thể xác định thứ tự nghiệp vụ vì event_time bị trùng.")).toBe(false);
    expect(isLateBlockReason(null)).toBe(false);
    expect(isLateBlockReason(undefined)).toBe(false);
  });
});
