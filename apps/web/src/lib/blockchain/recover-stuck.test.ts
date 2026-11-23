import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const maybeSingle = vi.fn();
const isEventRecorded = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServiceClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
    rpc,
  }),
}));
vi.mock("@/lib/blockchain/provider", () => ({
  getBlockchainReadOnlyContract: () => ({ isEventRecorded }),
  getBlockchainReadOnlyProvider: () => ({ getTransactionReceipt: vi.fn() }),
}));

import { recoverHashlessSubmittingEvent } from "./recover-stuck";

const EVENT_ID = "11111111-2222-4333-8444-555555555555";
const stuckRow = {
  id: EVENT_ID,
  event_type: "IN_TRANSIT",
  event_data_hash: `0x${"a".repeat(64)}`,
  performed_by: "99999999-2222-4333-8444-555555555555",
  created_at: "2026-11-18T13:37:33Z",
  tx_status: "submitting",
  transaction_hash: null,
  orders: { tracking_code: "DH2026111862536" },
};

describe("recoverHashlessSubmittingEvent", () => {
  beforeEach(() => {
    rpc.mockReset();
    maybeSingle.mockReset();
    isEventRecorded.mockReset();
    maybeSingle.mockResolvedValue({ data: stuckRow, error: null });
  });

  it("đưa event về pending khi contract chưa ghi event", async () => {
    isEventRecorded.mockResolvedValue(false);
    rpc.mockResolvedValue({ data: "requeued", error: null });
    const result = await recoverHashlessSubmittingEvent(EVENT_ID);
    expect(result.outcome).toBe("requeued");
    expect(rpc).toHaveBeenCalledWith("recover_hashless_submitting_event", { p_event_id: EVENT_ID, p_action: "requeue" });
  });

  it("không tự xử lý khi contract đã ghi mà chưa có transaction hash", async () => {
    isEventRecorded.mockResolvedValue(true);
    const result = await recoverHashlessSubmittingEvent(EVENT_ID);
    expect(result).toMatchObject({ outcome: "needs_transaction_hash", reason: "contract_already_recorded" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("từ chối transaction hash sai định dạng mà không gọi database", async () => {
    isEventRecorded.mockResolvedValue(true);
    const result = await recoverHashlessSubmittingEvent(EVENT_ID, { transactionHash: "0x123" });
    expect(result).toMatchObject({ outcome: "error", reason: "invalid_transaction_hash" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("không đụng tới event khi không đọc được trạng thái contract", async () => {
    isEventRecorded.mockRejectedValue(new Error("rpc down"));
    const result = await recoverHashlessSubmittingEvent(EVENT_ID);
    expect(result).toMatchObject({ outcome: "error", reason: "chain_unavailable" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("bỏ qua event đã có hash hoặc không còn submitting", async () => {
    maybeSingle.mockResolvedValue({ data: { ...stuckRow, transaction_hash: `0x${"b".repeat(64)}` }, error: null });
    expect((await recoverHashlessSubmittingEvent(EVENT_ID)).reason).toBe("event_state_changed");
    maybeSingle.mockResolvedValue({ data: { ...stuckRow, tx_status: "pending" }, error: null });
    expect((await recoverHashlessSubmittingEvent(EVENT_ID)).reason).toBe("event_state_changed");
    expect(isEventRecorded).not.toHaveBeenCalled();
  });

  it("báo bỏ qua khi khóa gửi còn mới thay vì coi là lỗi", async () => {
    isEventRecorded.mockResolvedValue(false);
    rpc.mockResolvedValue({ data: null, error: { message: "RECOVERY_TOO_RECENT" } });
    expect(await recoverHashlessSubmittingEvent(EVENT_ID)).toMatchObject({ outcome: "skipped", reason: "recovery_too_recent" });
  });
});
