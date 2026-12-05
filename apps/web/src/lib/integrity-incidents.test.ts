import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IntegrityFinding } from "@/lib/blockchain/integrity-analysis";

type Row = Record<string, unknown>;

const store: { incidents: Row[]; alerts: Row[] } = { incidents: [], alerts: [] };

/** Giả lập đủ phần supabase mà syncIncidents dùng. */
vi.mock("@/lib/correction-service", () => ({
  looseDb: () => ({
    from: (table: string) => {
      const rows = table === "alerts" ? store.alerts : store.incidents;
      return {
        select: () => ({ in: async () => ({ data: rows.map((row) => ({ ...row })), error: null }) }),
        insert: async (row: Row) => { rows.push({ id: `row-${rows.length + 1}`, recurrence: 1, reverted_at: null, ...row }); return { error: null }; },
        update: (patch: Row) => {
          const apply = (ids: unknown[]) => { for (const row of rows) if (ids.includes(row.id)) Object.assign(row, patch); return { error: null }; };
          return { eq: async (_column: string, id: unknown) => apply([id]), in: async (_column: string, ids: unknown[]) => apply(ids) };
        },
      };
    },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServiceClient: () => ({}) }));

const { syncIncidents } = await import("@/lib/integrity-incidents");

function mismatch(current: string): IntegrityFinding {
  return {
    orderId: "order-1", trackingCode: "DH1", code: "STATUS_MISMATCH", severity: "critical", eventId: null, eventType: null,
    message: "lệch", diffs: [{ field: "status", snapshot: "chain", current }],
  } as unknown as IntegrityFinding;
}

const scan = (findings: IntegrityFinding[], chainChecked = true) => syncIncidents(findings, ["order-1"], new Set(chainChecked ? ["order-1"] : []));
const acknowledge = () => Object.assign(store.incidents[0]!, { status: "acknowledged", acknowledge_note: "đã xem" });

describe("syncIncidents với sự cố đã ghi nhận", () => {
  beforeEach(() => { store.incidents.length = 0; store.alerts.length = 0; });

  it("không mở lại khi vẫn là đúng chỗ lệch đã ghi nhận", async () => {
    await scan([mismatch("CREATED")]);
    acknowledge();
    expect((await scan([mismatch("CREATED")])).reopened).toBe(0);
    expect(store.alerts).toHaveLength(1);
  });

  it("mở lại và cảnh báo khi đã hoàn tác, ghi nhận, rồi bị sửa lần nữa", async () => {
    await scan([mismatch("CREATED")]);
    await scan([]);
    acknowledge();
    expect((await scan([mismatch("CREATED")])).reopened).toBe(1);
    expect(store.incidents[0]).toMatchObject({ status: "open", recurrence: 2, acknowledge_note: null });
    expect(store.alerts).toHaveLength(2);
  });

  it("mở lại khi ghi nhận lúc còn sai, sau đó sửa đúng rồi lại sửa sai", async () => {
    await scan([mismatch("CREATED")]);
    acknowledge();
    await scan([]);
    expect(store.incidents[0]).toMatchObject({ status: "acknowledged" });
    expect((await scan([mismatch("CREATED")])).reopened).toBe(1);
  });

  it("mở lại khi bị sửa sang giá trị khác", async () => {
    await scan([mismatch("CREATED")]);
    acknowledge();
    expect((await scan([mismatch("ASSIGNED")])).reopened).toBe(1);
  });

  it("lượt quét không đọc blockchain không được coi là đã trở lại đúng", async () => {
    await scan([mismatch("CREATED")]);
    acknowledge();
    await scan([], false);
    expect((await scan([mismatch("CREATED")])).reopened).toBe(0);
  });
});
