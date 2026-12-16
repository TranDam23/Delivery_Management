// API /api/admin/blockchain/stuck-events: Liệt kê sự kiện kẹt không có transaction hash.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import {
  listHashlessSubmittingEvents,
  recoverHashlessSubmittingEvent,
} from "@/lib/blockchain/recover-stuck";

/** Kiểm tra dữ liệu gửi lên. */
const bodySchema = z.object({
  eventId: z.string().uuid(),
  transactionHash: z.string().trim().regex(/^0x[0-9a-fA-F]{64}$/, "Transaction hash phải gồm 0x và 64 ký tự hex.").optional(),
}).strict();

/** Thông báo tiếng Việt cho từng lý do khôi phục. */
const REASON_MESSAGE: Record<string, string> = {
  contract_already_recorded: "Contract đã ghi event này. Hãy nhập transaction hash lấy từ PolygonScan để hoàn tất.",
  dispatch_in_progress: "Event đang được gửi bởi tiến trình khác. Hãy thử lại sau ít phút.",
  recovery_too_recent: "Event mới bị kẹt chưa đủ 10 phút. Hãy chờ rồi thử lại để tránh trùng với lượt đang chạy.",
  event_state_changed: "Event không còn ở trạng thái submitting thiếu hash. Hãy tải lại.",
  event_not_found: "Không tìm thấy event.",
  chain_unavailable: "Không đọc được trạng thái contract trên Polygon Amoy. Hãy thử lại.",
  invalid_transaction_hash: "Transaction hash không hợp lệ.",
  lock_required_for_attach: "Không có khóa gửi tương ứng để gắn hash. Cần kiểm tra thủ công.",
  receipt_unavailable: "Không đọc được receipt của hash này từ chain.",
};

/** GET /api/admin/blockchain/stuck-events — event submitting không có transaction hash. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);
  try {
    return ok({ items: await listHashlessSubmittingEvents() });
  } catch (error) {
    console.error("Listing hashless submitting events failed", { error });
    return fail("Không thể tải danh sách event bị kẹt.", 500);
  }
}

/**
 * POST /api/admin/blockchain/stuck-events — khôi phục một event bị kẹt.
 * Server hỏi contract trước: chưa ghi thì đưa về pending, đã ghi thì cần hash giao dịch để đối soát.
 */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", 400);

  const outcome = await recoverHashlessSubmittingEvent(parsed.data.eventId, { transactionHash: parsed.data.transactionHash });
  await writeAuditLog({
    userId: auth.userId,
    action: "BLOCKCHAIN_STUCK_EVENT_RECOVERY",
    entityType: "blockchain_event",
    entityId: parsed.data.eventId,
    newData: { outcome: outcome.outcome, reason: outcome.reason ?? null, transactionHash: parsed.data.transactionHash ?? null },
    request,
  });

  if (outcome.outcome === "requeued" || outcome.outcome === "hash_attached") return ok(outcome);
  const message = (outcome.reason && REASON_MESSAGE[outcome.reason]) || "Không thể khôi phục event này.";
  return fail(message, outcome.outcome === "needs_transaction_hash" ? 409 : outcome.outcome === "error" ? 502 : 409);
}
