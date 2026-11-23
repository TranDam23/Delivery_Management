/**
 * Client Gemini tối giản qua REST (không thêm thư viện). Chỉ dùng ở server, khóa lấy từ GEMINI_API_KEY.
 * Tên model đọc từ GEMINI_MODEL; thiếu thì thử lần lượt các tên mặc định vì Google đổi tên model theo thời gian.
 */

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const REQUEST_TIMEOUT_MS = 25_000;
const DEFAULT_MODELS = ["gemini-2.5-flash", "gemini-flash-latest"];

export type GeminiFailureReason = "not_configured" | "model_not_found" | "http_error" | "timeout" | "empty" | "invalid_json";

export class GeminiError extends Error {
  constructor(readonly reason: GeminiFailureReason, message: string, readonly status?: number) {
    super(message);
    this.name = "GeminiError";
  }
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export function geminiModelCandidates(): string[] {
  const configured = process.env.GEMINI_MODEL?.trim();
  return Array.from(new Set([...(configured ? [configured] : []), ...DEFAULT_MODELS]));
}

export interface GeminiJsonRequest {
  systemInstruction: string;
  userContent: string;
  /** Schema theo định dạng OpenAPI mà Gemini yêu cầu (type viết hoa). */
  responseSchema: Record<string, unknown>;
}

export interface GeminiJsonResult {
  model: string;
  data: unknown;
}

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

  if (response.status === 404) throw new GeminiError("model_not_found", `Model ${model} không tồn tại.`, 404);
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

/** Gọi Gemini và nhận JSON. Model không tồn tại thì thử tên kế tiếp; các lỗi khác dừng ngay. */
export async function callGeminiJson(request: GeminiJsonRequest): Promise<GeminiJsonResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new GeminiError("not_configured", "Chưa cấu hình GEMINI_API_KEY.");

  let lastError: GeminiError | null = null;
  for (const model of geminiModelCandidates()) {
    try {
      return { model, data: await callModel(model, request, apiKey) };
    } catch (error) {
      if (error instanceof GeminiError && error.reason === "model_not_found") {
        lastError = error;
        continue;
      }
      throw error;
    }
  }
  throw lastError ?? new GeminiError("model_not_found", "Không có model Gemini nào khả dụng.");
}
