/**
 * Client Gemini tối giản qua REST (không thêm thư viện). Chỉ dùng ở server, khóa lấy từ GEMINI_API_KEY.
 * Tên model đọc từ GEMINI_MODEL; thiếu thì thử lần lượt các tên mặc định vì Google đổi tên model theo thời gian.
 */

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
/** Thời gian tối đa chờ Gemini trả lời. */
const REQUEST_TIMEOUT_MS = 25_000;
/** Đã thử với khóa miễn phí tháng 11/2026: gemini-2.5-flash không còn cấp cho khóa mới (404), các bản 3.x lite trả lời trong vài giây. */
const DEFAULT_MODELS = ["gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-3.5-flash"];

/** Các lý do gọi Gemini thất bại. */
export type GeminiFailureReason = "not_configured" | "model_not_found" | "busy" | "http_error" | "timeout" | "empty" | "invalid_json";

/** Lỗi khi gọi Gemini, kèm lý do. */
export class GeminiError extends Error {
  constructor(readonly reason: GeminiFailureReason, message: string, readonly status?: number) {
    super(message);
    this.name = "GeminiError";
  }
}

/** Kiểm tra đã cấu hình khóa API chưa. */
export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

/** Danh sách model sẽ thử lần lượt. */
export function geminiModelCandidates(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  return Array.from(new Set([...(configured ? [configured] : []), ...DEFAULT_MODELS]));
}

/** Yêu cầu gửi tới Gemini. */
export interface GeminiJsonRequest {
  systemInstruction: string;
  userContent: string;
  /** Schema theo định dạng OpenAPI mà Gemini yêu cầu (type viết hoa). */
  responseSchema: Record<string, unknown>;
}

/** Kết quả JSON nhận được. */
export interface GeminiJsonResult {
  model: string;
  data: unknown;
}

/** Gọi một model Gemini. */
async function callModel(model: string, request: GeminiJsonRequest, apiKey: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.systemInstruction }] },
        contents: [{ role: "user", parts: [{ text: request.userContent }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 8192,
          responseMimeType: "application/json",
          responseSchema: request.responseSchema,
        },
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new GeminiError("timeout", "Gemini phản hồi quá chậm.");
    }
    throw new GeminiError("http_error", "Không kết nối được tới Gemini.");
  }

  if (response.status === 404) throw new GeminiError("model_not_found", `Model ${model} không tồn tại hoặc không còn dùng được.`, 404);
  // Quá tải hoặc hết hạn mức của riêng model này: model khác có thể vẫn dùng được.
  if (response.status === 429 || response.status === 503) throw new GeminiError("busy", `Model ${model} đang quá tải hoặc hết hạn mức.`, response.status);
  if (!response.ok) throw new GeminiError("http_error", `Gemini trả mã ${response.status}.`, response.status);

  const payload: unknown = await response.json().catch(() => null);
  const text = extractText(payload);
  if (!text) throw new GeminiError("empty", "Gemini không trả nội dung.");
  try {
    return JSON.parse(text);
  } catch {
    throw new GeminiError("invalid_json", "Gemini trả nội dung không phải JSON hợp lệ.");
  }
}

/** Lấy phần chữ trong phản hồi của Gemini. */
export function extractText(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates)) return null;
  const parts = (candidates[0] as { content?: { parts?: unknown } } | undefined)?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const text = parts
    .map((part) => (typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : ""))
    .join("")
    .trim();
  return text || null;
}

/** Tổng thời gian tối đa cho cả chuỗi thử model, để route không vượt giới hạn thời gian của Vercel. */
const TOTAL_BUDGET_MS = 45_000;

/** Gọi Gemini và nhận JSON. Model không tồn tại, quá tải hoặc hết hạn mức thì thử tên kế tiếp; các lỗi khác dừng ngay. */
export async function callGeminiJson(request: GeminiJsonRequest): Promise<GeminiJsonResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new GeminiError("not_configured", "Chưa cấu hình GEMINI_API_KEY.");

  const startedAt = Date.now();
  let lastError: GeminiError | null = null;
  for (const model of geminiModelCandidates()) {
    if (lastError && Date.now() - startedAt > TOTAL_BUDGET_MS - REQUEST_TIMEOUT_MS) break;
    try {
      return { model, data: await callModel(model, request, apiKey) };
    } catch (error) {
      if (error instanceof GeminiError && (error.reason === "model_not_found" || error.reason === "busy")) {
        lastError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastError ?? new GeminiError("model_not_found", "Không có model Gemini nào khả dụng.");
}
