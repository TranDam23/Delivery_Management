// Tạo báo cáo rủi ro giao hàng bằng Gemini, có dự phòng bằng quy tắc.

import { z } from "zod";
import {
  assessOrderByRules,
  codBucket,
  type RiskAssessment,
  type RiskLevel,
  type RiskOrderInput,
} from "@/lib/ai/delivery-risk-rules";
import { callGeminiJson, GeminiError, isGeminiConfigured } from "@/lib/ai/gemini";

/** Số đơn nguy cơ cao nhất gửi cho AI mỗi lần: giới hạn chi phí và hạn mức miễn phí. */
export const AI_ORDER_LIMIT = 20;
/** Số đơn hiển thị trên trang gợi ý. */
export const REPORT_ITEM_LIMIT = 30;

/** Tình trạng gọi AI. */
export type AiStatus = "ok" | "not_configured" | "unavailable" | "rate_limited";

/** Một đơn trong báo cáo rủi ro. */
export interface RiskItem extends RiskAssessment {
  riskLevel: RiskLevel;
  riskPercent: number;
  /** Nguồn của đánh giá hiển thị: AI hoặc quy tắc dự phòng. */
  source: "ai" | "rules";
  /** Thứ tự nên xử lý, 1 là trước tiên; null nếu không thuộc nhóm AI xếp hạng. */
  priorityRank: number | null;
}

/** Báo cáo rủi ro hoàn chỉnh. */
export interface RiskReport {
  generatedAt: string;
  aiStatus: AiStatus;
  aiModel: string | null;
  summary: string | null;
  totals: { scanned: number; high: number; medium: number; low: number };
  items: RiskItem[];
}

/** Kiểm tra định dạng từng mục AI trả về. */
const aiItemSchema = z.object({
  ref: z.string(),
  risk_level: z.enum(["low", "medium", "high"]),
  risk_percent: z.number(),
  priority_rank: z.number().optional(),
  reasons: z.array(z.string()).default([]),
  actions: z.array(z.string()).default([]),
});
/** Kiểm tra định dạng toàn bộ câu trả lời của AI. */
const aiResponseSchema = z.object({
  summary: z.string().default(""),
  items: z.array(aiItemSchema),
});
/** Kiểu câu trả lời của AI. */
export type AiResponse = z.infer<typeof aiResponseSchema>;

/** Cấu trúc JSON bắt Gemini trả về. */
export const GEMINI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    summary: { type: "STRING" },
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          ref: { type: "STRING" },
          risk_level: { type: "STRING", enum: ["low", "medium", "high"] },
          risk_percent: { type: "INTEGER" },
          priority_rank: { type: "INTEGER" },
          reasons: { type: "ARRAY", items: { type: "STRING" } },
          actions: { type: "ARRAY", items: { type: "STRING" } },
        },
        required: ["ref", "risk_level", "risk_percent", "priority_rank", "reasons", "actions"],
      },
    },
  },
  required: ["summary", "items"],
};

/** Chỉ dẫn vai trò và quy tắc cho AI. */
export const SYSTEM_INSTRUCTION = `Bạn là trợ lý hỗ trợ điều phối viên của hệ thống giao nhận hàng DeliverTrust.
Nhiệm vụ: dựa trên số liệu từng đơn đang vận chuyển, đánh giá nguy cơ GIAO TRỄ và đề xuất việc điều phối nên làm.

Quy tắc bắt buộc:
- Chỉ dùng dữ liệu được cung cấp, không bịa thêm thông tin, không nêu tên người, địa chỉ hay số điện thoại.
- Bạn chỉ ĐỀ XUẤT; điều phối viên là người quyết định. Không viết như thể hệ thống sẽ tự thực hiện.
- Đơn đã quá hạn (hours_to_eta âm) luôn là nguy cơ cao.
- Cân nhắc đặc biệt tiến độ chặng giao cuối (last_mile): chưa phân công, đã phân công nhưng chưa giao, giao thất bại.
- risk_percent là xác suất giao trễ từ 0 đến 100 và nhất quán với risk_level (low dưới 40, medium từ 40 đến 69, high từ 70).
- priority_rank là thứ tự nên xử lý, số 1 xử lý trước, không trùng nhau, ưu tiên đơn sắp hoặc đã quá hạn và rủi ro cao.
- Mỗi đơn tối đa 3 lý do và 3 đề xuất, mỗi câu tiếng Việt ngắn gọn dưới 120 ký tự.
- Đề xuất phải là việc điều phối viên làm được: phân công hoặc phân công lại shipper, liên hệ shipper, liên hệ người nhận để hẹn giao, ưu tiên xử lý trước, kiểm tra hàng ở kho, cân nhắc giao lại hoặc hoàn hàng.
- summary là 2 đến 3 câu tiếng Việt tóm tắt tình hình chung và việc nên làm trước.
- Trả về đúng JSON theo schema, ref phải trùng với ref của đơn đã cho.`;

/** Dữ liệu một đơn gửi cho AI, không chứa thông tin cá nhân. */
interface AiPayloadOrder {
  ref: string;
  status: string;
  service: string;
  zone: string | null;
  hours_to_eta: number | null;
  hours_since_update: number;
  rule_score: number;
  rule_level: RiskLevel;
  last_mile: { state: string; failed_attempts: number; hours_since_assigned: number | null };
  legs_done: number;
  legs_total: number;
  cod: string;
}

/** Payload đã ẩn danh: chỉ có mã tham chiếu tạm, trạng thái và con số, không có mã vận đơn hay thông tin liên hệ. */
export function buildAiPayload(
  pairs: Array<{ order: RiskOrderInput; assessment: RiskAssessment }>,
): { ordersByRef: Map<string, RiskAssessment>; payload: AiPayloadOrder[] } {
  const ordersByRef = new Map<string, RiskAssessment>();
  /** Dữ liệu gửi cho AI; mỗi đơn dùng mã tạm O1, O2... */
  const payload = pairs.map(({ order, assessment }, index) => {
    const ref = `O${index + 1}`;
    ordersByRef.set(ref, assessment);
    return {
      ref,
      status: assessment.statusCode,
      service: assessment.serviceType,
      zone: order.zone,
      hours_to_eta: assessment.hoursToEta,
      hours_since_update: assessment.hoursSinceUpdate,
      rule_score: assessment.ruleScore,
      rule_level: assessment.ruleLevel,
      last_mile: {
        state: assessment.lastMile.state,
        failed_attempts: assessment.lastMile.attempts,
        hours_since_assigned: assessment.lastMile.hoursSinceAssigned,
      },
      legs_done: assessment.legsDone,
      legs_total: assessment.legsTotal,
      cod: codBucket(order.codAmount),
    };
  });
  return { ordersByRef, payload };
}

/** Cắt gọn danh sách câu do AI trả về. */
function cleanLines(lines: string[], limit: number): string[] {
  return lines.map((line) => line.trim().slice(0, 160)).filter((line) => line.length > 0).slice(0, limit);
}

/** Ép phần trăm vào khoảng 0 đến 100. */
function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 0)));
}

/** Tạo mục báo cáo từ kết quả chấm bằng quy tắc. */
function ruleItem(assessment: RiskAssessment): RiskItem {
  return { ...assessment, riskLevel: assessment.ruleLevel, riskPercent: assessment.ruleScore, source: "rules", priorityRank: null };
}

/**
 * Ghép đánh giá của AI vào kết quả theo quy tắc. Các chốt an toàn: ref lạ bị bỏ qua, phần trăm được ép về
 * 0 đến 100, đơn đã quá hạn không bao giờ bị hạ xuống dưới mức cao, lý do hoặc đề xuất trống thì giữ bản quy tắc.
 */
export function mergeAiAssessments(
  assessments: RiskAssessment[],
  ordersByRef: Map<string, RiskAssessment>,
  ai: AiResponse,
): RiskItem[] {
  const byOrderId = new Map<string, RiskItem>(assessments.map((assessment) => [assessment.orderId, ruleItem(assessment)]));

  for (const aiItem of ai.items) {
    const assessment = ordersByRef.get(aiItem.ref);
    if (!assessment) continue;
    const overdue = assessment.hoursToEta !== null && assessment.hoursToEta < 0;
    const percent = clampPercent(aiItem.risk_percent);
    let level: RiskLevel = aiItem.risk_level;
    if (overdue && level !== "high") level = "high";
    const reasons = cleanLines(aiItem.reasons, 3);
    const actions = cleanLines(aiItem.actions, 3);
    const rank = typeof aiItem.priority_rank === "number" && Number.isFinite(aiItem.priority_rank) && aiItem.priority_rank > 0
      ? Math.round(aiItem.priority_rank)
      : null;
    byOrderId.set(assessment.orderId, {
      ...assessment,
      riskLevel: level,
      riskPercent: overdue ? Math.max(percent, 70) : percent,
      source: "ai",
      priorityRank: rank,
      reasons: reasons.length > 0 ? reasons : assessment.reasons,
      actions: actions.length > 0 ? actions : assessment.actions,
    });
  }
  return Array.from(byOrderId.values());
}

/** Thứ tự ưu tiên của mức rủi ro. */
const LEVEL_ORDER: Record<RiskLevel, number> = { high: 0, medium: 1, low: 2 };

/** Sắp xếp đơn theo mức ưu tiên. */
export function sortRiskItems(items: RiskItem[]): RiskItem[] {
  return [...items].sort((a, b) => {
    const rankA = a.priorityRank ?? Number.MAX_SAFE_INTEGER;
    const rankB = b.priorityRank ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    if (LEVEL_ORDER[a.riskLevel] !== LEVEL_ORDER[b.riskLevel]) return LEVEL_ORDER[a.riskLevel] - LEVEL_ORDER[b.riskLevel];
    if (a.riskPercent !== b.riskPercent) return b.riskPercent - a.riskPercent;
    return (a.hoursToEta ?? Number.MAX_SAFE_INTEGER) - (b.hoursToEta ?? Number.MAX_SAFE_INTEGER);
  });
}

/** Tùy chọn khi lập báo cáo. */
export interface BuildReportOptions {
  now?: number;
  /** false khi bị giới hạn tần suất hoặc người dùng không cần gọi AI. */
  allowAi?: boolean;
  rateLimited?: boolean;
}

/** Dựng báo cáo: chấm điểm bằng quy tắc, rồi nhờ Gemini lập luận cho nhóm nguy cơ cao nhất. */
export async function buildRiskReport(orders: RiskOrderInput[], options: BuildReportOptions = {}): Promise<RiskReport> {
  const now = options.now ?? Date.now();
  /** Ghép mỗi đơn với đánh giá bằng quy tắc. */
  const pairs = orders.map((order) => ({ order, assessment: assessOrderByRules(order, now) }));
  /** Danh sách đánh giá bằng quy tắc. */
  const assessments = pairs.map((pair) => pair.assessment);
  const totals = {
    scanned: assessments.length,
    high: assessments.filter((item) => item.ruleLevel === "high").length,
    medium: assessments.filter((item) => item.ruleLevel === "medium").length,
    low: assessments.filter((item) => item.ruleLevel === "low").length,
  };

  const base = { generatedAt: new Date(now).toISOString(), totals };
  /** Tạo báo cáo chỉ dùng quy tắc khi không gọi được AI. */
  const ruleOnly = (aiStatus: AiStatus): RiskReport => ({
    ...base,
    aiStatus,
    aiModel: null,
    summary: null,
    items: sortRiskItems(assessments.map(ruleItem)).slice(0, REPORT_ITEM_LIMIT),
  });

  if (!isGeminiConfigured()) return ruleOnly("not_configured");
  if (options.rateLimited || options.allowAi === false) return ruleOnly("rate_limited");

  const top = [...pairs]
    .sort((a, b) => b.assessment.ruleScore - a.assessment.ruleScore)
    .filter((pair) => pair.assessment.ruleScore > 0)
    .slice(0, AI_ORDER_LIMIT);
  if (top.length === 0) return { ...ruleOnly("ok"), aiStatus: "ok", summary: "Hiện không có đơn nào có dấu hiệu giao trễ." };

  const { ordersByRef, payload } = buildAiPayload(top);
  try {
    const result = await callGeminiJson({
      systemInstruction: SYSTEM_INSTRUCTION,
      userContent: JSON.stringify({ now_utc: new Date(now).toISOString(), total_active_orders: assessments.length, orders: payload }),
      responseSchema: GEMINI_RESPONSE_SCHEMA,
    });
    const parsed = aiResponseSchema.safeParse(result.data);
    if (!parsed.success) throw new GeminiError("invalid_json", "Gemini trả dữ liệu sai cấu trúc.");
    const merged = mergeAiAssessments(assessments, ordersByRef, parsed.data);
    return {
      ...base,
      aiStatus: "ok",
      aiModel: result.model,
      summary: parsed.data.summary.trim().slice(0, 600) || null,
      items: sortRiskItems(merged).slice(0, REPORT_ITEM_LIMIT),
    };
  } catch (error) {
    console.error("Gemini delivery-risk analysis failed", { reason: error instanceof GeminiError ? error.reason : "unexpected", status: error instanceof GeminiError ? error.status : undefined });
    return ruleOnly("unavailable");
  }
}
