import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assessOrderByRules,
  codBucket,
  lastMileProgress,
  riskLevelFromScore,
  type RiskLegInput,
  type RiskOrderInput,
} from "./delivery-risk-rules";
import { buildAiPayload, buildRiskReport, mergeAiAssessments, sortRiskItems } from "./delivery-risk";
import { extractText, geminiModelCandidates } from "./gemini";

const NOW = Date.parse("2026-11-23T08:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function leg(overrides: Partial<RiskLegInput> = {}): RiskLegInput {
  return {
    legType: "LAST_MILE", status: "PENDING", sequenceNo: 3, isReturn: false, attemptNo: 1,
    assignedStaffId: null, assignedAt: null, completedAt: null, updatedAt: null, ...overrides,
  };
}

function order(overrides: Partial<RiskOrderInput> = {}): RiskOrderInput {
  return {
    id: "order-1",
    trackingCode: "DH20261123ABC123",
    serviceType: "standard",
    statusCode: "IN_TRANSIT",
    statusName: "Đang trung chuyển",
    createdAt: new Date(NOW - 10 * HOUR).toISOString(),
    updatedAt: new Date(NOW - 1 * HOUR).toISOString(),
    // Hạn giao còn 40 giờ nên mặc định không có áp lực thời gian.
    expectedDeliveryDate: new Date(NOW + 40 * HOUR).toISOString(),
    zone: "same_province",
    codAmount: 0,
    legs: [leg({ legType: "PICKUP", status: "COMPLETED", sequenceNo: 1 }), leg({ legType: "TRANSFER", status: "IN_PROGRESS", sequenceNo: 2 }), leg()],
    ...overrides,
  };
}

describe("riskLevelFromScore", () => {
  it("chia mức theo ngưỡng 40 và 70", () => {
    expect(riskLevelFromScore(0)).toBe("low");
    expect(riskLevelFromScore(39)).toBe("low");
    expect(riskLevelFromScore(40)).toBe("medium");
    expect(riskLevelFromScore(69)).toBe("medium");
    expect(riskLevelFromScore(70)).toBe("high");
  });
});

describe("assessOrderByRules", () => {
  it("đơn còn nhiều thời gian và đang chạy đúng tiến độ thì nguy cơ thấp", () => {
    const result = assessOrderByRules(order(), NOW);
    expect(result.ruleLevel).toBe("low");
    expect(result.hoursToEta).toBe(40);
  });

  it("đơn đã quá hạn luôn ở mức cao", () => {
    const result = assessOrderByRules(order({ expectedDeliveryDate: new Date(NOW - 5 * HOUR).toISOString() }), NOW);
    expect(result.ruleLevel).toBe("high");
    expect(result.reasons.join(" ")).toContain("quá thời gian giao dự kiến");
    expect(result.actions.join(" ")).toContain("Ưu tiên");
  });

  it("chặng giao cuối chưa phân công khi sắp tới hạn làm tăng nguy cơ và đề xuất phân công", () => {
    const soon = order({ expectedDeliveryDate: new Date(NOW + 8 * HOUR).toISOString() });
    const result = assessOrderByRules(soon, NOW);
    expect(result.ruleScore).toBeGreaterThanOrEqual(40);
    expect(result.actions.join(" ")).toContain("Phân công shipper");
  });

  it("giao thất bại nhiều lần làm điểm tăng và nêu số lần thất bại", () => {
    const failed = order({
      statusCode: "DELIVERY_FAILED",
      legs: [leg({ status: "FAILED", attemptNo: 3, assignedStaffId: "s1", assignedAt: new Date(NOW - 5 * HOUR).toISOString() })],
    });
    const result = assessOrderByRules(failed, NOW);
    expect(result.lastMile.state).toBe("failed");
    expect(result.lastMile.attempts).toBe(3);
    expect(result.reasons.join(" ")).toContain("3 lần");
    expect(result.ruleLevel).not.toBe("low");
  });

  it("đơn lâu không cập nhật bị cộng điểm và gợi ý kiểm tra", () => {
    const stale = order({ updatedAt: new Date(NOW - 30 * HOUR).toISOString() });
    const result = assessOrderByRules(stale, NOW);
    expect(result.reasons.join(" ")).toContain("Chưa có cập nhật");
    expect(result.ruleScore).toBeGreaterThan(assessOrderByRules(order(), NOW).ruleScore);
  });

  it("điểm luôn nằm trong khoảng 0 đến 100", () => {
    const worst = order({
      expectedDeliveryDate: new Date(NOW - 200 * HOUR).toISOString(),
      updatedAt: new Date(NOW - 100 * HOUR).toISOString(),
      statusCode: "DELIVERY_FAILED",
      legs: [leg({ status: "FAILED", attemptNo: 5 })],
    });
    const result = assessOrderByRules(worst, NOW);
    expect(result.ruleScore).toBeLessThanOrEqual(100);
    expect(result.ruleScore).toBeGreaterThanOrEqual(0);
  });

  it("bỏ qua chặng đã hủy và chặng hoàn hàng khi tính tiến độ", () => {
    const result = assessOrderByRules(order({ legs: [leg({ status: "CANCELLED" }), leg({ isReturn: true, status: "PENDING", sequenceNo: 4 })] }), NOW);
    expect(result.legsTotal).toBe(0);
    expect(result.lastMile.state).toBe("none");
  });
});

describe("lastMileProgress", () => {
  it("phân biệt các trạng thái của chặng giao cuối", () => {
    const assignedAt = new Date(NOW - 8 * HOUR).toISOString();
    expect(lastMileProgress(order({ legs: [leg({ assignedStaffId: "s", assignedAt, status: "ASSIGNED" })] }), NOW)).toMatchObject({ state: "assigned", hoursSinceAssigned: 8 });
    expect(lastMileProgress(order({ legs: [leg({ status: "IN_PROGRESS", assignedStaffId: "s" })] }), NOW).state).toBe("in_progress");
    expect(lastMileProgress(order({ legs: [leg({ status: "COMPLETED" })] }), NOW).state).toBe("completed");
  });
});

describe("codBucket", () => {
  it("gom tiền COD vào nhóm để không gửi số tiền chính xác cho AI", () => {
    expect(codBucket(0)).toBe("none");
    expect(codBucket(500_000)).toBe("under_1m");
    expect(codBucket(3_000_000)).toBe("1m_to_5m");
    expect(codBucket(9_000_000)).toBe("over_5m");
  });
});

describe("buildAiPayload", () => {
  it("không đưa mã vận đơn hay thông tin liên hệ vào dữ liệu gửi AI", () => {
    const input = order({ codAmount: 3_500_000 });
    const { payload, ordersByRef } = buildAiPayload([{ order: input, assessment: assessOrderByRules(input, NOW) }]);
    const text = JSON.stringify(payload);
    expect(text).not.toContain(input.trackingCode);
    expect(text).not.toContain(input.id);
    expect(text).not.toContain("3500000");
    expect(payload[0]?.ref).toBe("O1");
    expect(ordersByRef.get("O1")?.trackingCode).toBe(input.trackingCode);
  });
});

describe("mergeAiAssessments", () => {
  const first = order({ id: "a", trackingCode: "A1", expectedDeliveryDate: new Date(NOW - 2 * HOUR).toISOString() });
  const second = order({ id: "b", trackingCode: "B1" });
  const assessments = [first, second].map((item) => assessOrderByRules(item, NOW));
  const refs = new Map([["O1", assessments[0]!], ["O2", assessments[1]!]]);

  it("dùng đánh giá của AI, bỏ ref lạ và ép phần trăm về 0 đến 100", () => {
    const merged = mergeAiAssessments(assessments, refs, {
      summary: "x",
      items: [
        { ref: "O2", risk_level: "medium", risk_percent: 250, priority_rank: 2, reasons: ["  Lý do  "], actions: ["Liên hệ shipper"] },
        { ref: "O99", risk_level: "high", risk_percent: 99, priority_rank: 1, reasons: [], actions: [] },
      ],
    });
    const b = merged.find((item) => item.orderId === "b");
    expect(b).toMatchObject({ source: "ai", riskPercent: 100, riskLevel: "medium", priorityRank: 2, reasons: ["Lý do"], actions: ["Liên hệ shipper"] });
    expect(merged).toHaveLength(2);
  });

  it("không cho AI hạ đơn đã quá hạn xuống dưới mức cao", () => {
    const merged = mergeAiAssessments(assessments, refs, {
      summary: "",
      items: [{ ref: "O1", risk_level: "low", risk_percent: 5, priority_rank: 1, reasons: [], actions: [] }],
    });
    const a = merged.find((item) => item.orderId === "a");
    expect(a?.riskLevel).toBe("high");
    expect(a?.riskPercent).toBeGreaterThanOrEqual(70);
    // Lý do và đề xuất trống thì giữ bản theo quy tắc.
    expect(a?.reasons.length).toBeGreaterThan(0);
  });

  it("sắp xếp theo thứ tự ưu tiên của AI trước, rồi theo mức nguy cơ", () => {
    const merged = mergeAiAssessments(assessments, refs, {
      summary: "",
      items: [{ ref: "O2", risk_level: "medium", risk_percent: 50, priority_rank: 1, reasons: ["r"], actions: ["a"] }],
    });
    expect(sortRiskItems(merged)[0]?.orderId).toBe("b");
  });
});

describe("buildRiskReport", () => {
  const original = { key: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL };
  beforeEach(() => { delete process.env.GEMINI_MODEL; });
  afterEach(() => {
    vi.unstubAllGlobals();
    if (original.key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = original.key;
    if (original.model === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = original.model;
  });

  const overdue = order({ id: "late", trackingCode: "LATE1", expectedDeliveryDate: new Date(NOW - 3 * HOUR).toISOString() });

  it("chưa có khóa Gemini thì trả đánh giá theo quy tắc và không gọi mạng", async () => {
    delete process.env.GEMINI_API_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const report = await buildRiskReport([overdue, order()], { now: NOW });
    expect(report.aiStatus).toBe("not_configured");
    expect(report.items[0]?.source).toBe("rules");
    expect(report.totals).toMatchObject({ scanned: 2, high: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("bị giới hạn tần suất thì không gọi Gemini", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const report = await buildRiskReport([overdue], { now: NOW, rateLimited: true });
    expect(report.aiStatus).toBe("rate_limited");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gọi Gemini, ghép kết quả và gửi khóa qua header chứ không qua URL", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const aiBody = { summary: "Ưu tiên đơn trễ.", items: [{ ref: "O1", risk_level: "high", risk_percent: 92, priority_rank: 1, reasons: ["Đã quá hạn"], actions: ["Liên hệ shipper"] }] };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(aiBody) }] } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const report = await buildRiskReport([overdue], { now: NOW });
    expect(report.aiStatus).toBe("ok");
    expect(report.summary).toBe("Ưu tiên đơn trễ.");
    expect(report.items[0]).toMatchObject({ source: "ai", riskPercent: 92, priorityRank: 1 });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).not.toContain("test-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key");
    expect(String(init.body)).not.toContain("LATE1");
  });

  it("Gemini lỗi thì quay về quy tắc thay vì làm hỏng trang", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("boom", { status: 500 })));
    const report = await buildRiskReport([overdue], { now: NOW });
    expect(report.aiStatus).toBe("unavailable");
    expect(report.items[0]?.source).toBe("rules");
  });

  it("trả JSON sai cấu trúc thì coi như không khả dụng", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{\"foo\":1}" }] } }] }), { status: 200 })));
    expect((await buildRiskReport([overdue], { now: NOW })).aiStatus).toBe("unavailable");
  });

  it("thử model kế tiếp khi model đầu không tồn tại", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    process.env.GEMINI_MODEL = "model-cu";
    const ok = { candidates: [{ content: { parts: [{ text: JSON.stringify({ summary: "", items: [] }) }] } }] };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response("not found", { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(ok), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const report = await buildRiskReport([overdue], { now: NOW });
    expect(report.aiStatus).toBe("ok");
    expect(report.aiModel).toBe("gemini-3.1-flash-lite");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("không có đơn nào đáng chú ý thì không gọi Gemini", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const report = await buildRiskReport([order()], { now: NOW });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(report.aiStatus).toBe("ok");
  });
});

describe("gemini helpers", () => {
  it("lấy văn bản từ phản hồi và bỏ qua dữ liệu lạ", () => {
    expect(extractText({ candidates: [{ content: { parts: [{ text: "a" }, { text: "b" }] } }] })).toBe("ab");
    expect(extractText({})).toBeNull();
    expect(extractText(null)).toBeNull();
  });

  it("đặt model cấu hình lên đầu danh sách thử", () => {
    process.env.GEMINI_MODEL = "gemini-x";
    expect(geminiModelCandidates()[0]).toBe("gemini-x");
    delete process.env.GEMINI_MODEL;
  });
});
