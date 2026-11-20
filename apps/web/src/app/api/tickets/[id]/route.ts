import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  RoleCode,
  TICKET_RESPONSE_MIN_LENGTH,
  TICKET_STATUS_LABEL,
  TicketStatus,
  canTransitionTicket,
  isTicketStatus,
  ticketNeedsResponse,
} from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getAuthFromRequest } from "@/lib/auth";
import { ok, fail } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { checkOrderViewAccess } from "@/lib/order-access";
import { isMailConfigured, sendMail } from "@/lib/mailer";
import { escapeHtml } from "@/lib/invoice";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const patchSchema = z.object({
  status: z.string().refine(isTicketStatus, "Trạng thái ticket không hợp lệ."),
  response: z.string().trim().max(2000).optional(),
}).strict();

/**
 * PATCH /api/tickets/:id — tiếp nhận, phản hồi và đóng ticket.
 * Đóng ticket (giải quyết/từ chối) bắt buộc có phản hồi. Ticket đã đóng không mở lại.
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return fail("Forbidden", 403);

  const parsedId = z.string().uuid().safeParse((await params).id);
  if (!parsedId.success) return fail("Mã ticket không hợp lệ.", 400);
  const ticketId = parsedId.data.toLowerCase();
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", 400);
  const target = parsed.data.status as TicketStatus;
  const responseText = parsed.data.response?.trim() || null;

  const supabase = getSupabaseServiceClient();
  const { data: ticket, error: ticketError } = await supabase.from("order_feedback")
    .select("id, order_id, kind, source, status, submitted_by, response")
    .eq("id", ticketId).maybeSingle();
  if (ticketError) return fail("Không thể tải ticket.", 500);
  if (!ticket || ticket.kind !== "COMPLAINT") return fail("Không tìm thấy ticket.", 404);

  const access = await checkOrderViewAccess(supabase, auth, ticket.order_id);
  if (!access.allowed) return fail(access.error, access.status);

  if (!isTicketStatus(ticket.status) || !canTransitionTicket(ticket.status, target)) {
    return fail(`Không thể chuyển ticket từ "${TICKET_STATUS_LABEL[ticket.status as TicketStatus] ?? ticket.status}" sang "${TICKET_STATUS_LABEL[target]}".`, 409);
  }
  if (ticketNeedsResponse(target) && (!responseText || responseText.length < TICKET_RESPONSE_MIN_LENGTH)) {
    return fail(`Cần nhập phản hồi cho người gửi (ít nhất ${TICKET_RESPONSE_MIN_LENGTH} ký tự) khi đóng ticket.`, 400);
  }

  const closing = target === TicketStatus.RESOLVED || target === TicketStatus.REJECTED;
  // Điều kiện `status = trạng thái đã đọc` chặn hai người xử lý cùng lúc.
  const { data: updated, error: updateError } = await supabase.from("order_feedback")
    .update({
      status: target,
      response: responseText ?? ticket.response,
      handled_by: auth.userId,
      handled_at: new Date().toISOString(),
    })
    .eq("id", ticketId)
    .eq("status", ticket.status)
    .select("id")
    .maybeSingle();
  if (updateError) {
    console.error("Updating ticket failed", { ticketId, code: updateError.code, message: updateError.message });
    return fail("Không thể cập nhật ticket.", 500);
  }
  if (!updated) return fail("Ticket vừa được người khác xử lý. Hãy tải lại danh sách.", 409);

  const { data: order } = await supabase.from("orders").select("tracking_code").eq("id", ticket.order_id).maybeSingle();
  const trackingCode = order?.tracking_code ?? "";

  // Đóng cảnh báo gắn với ticket để điều phối không phải xử lý hai nơi.
  if (closing) {
    const { error: alertError } = await supabase.from("alerts")
      .update({ status: "resolved", resolved_at: new Date().toISOString(), resolved_by: auth.userId })
      .eq("alert_type", "CUSTOMER_COMPLAINT")
      .neq("status", "resolved")
      .contains("details", { feedback_id: ticketId });
    if (alertError) console.error("Resolving ticket alert failed", { ticketId, message: alertError.message });
  }

  // Báo kết quả cho người gửi ticket: thông báo trong app (có tài khoản) hoặc email (người nhận vãng lai).
  const message = `Ticket đơn ${trackingCode}: ${TICKET_STATUS_LABEL[target]}.${responseText ? ` Phản hồi: ${responseText}` : ""}`;
  if (ticket.submitted_by) {
    const { error: notifyError } = await supabase.from("notifications").insert({
      user_id: ticket.submitted_by,
      order_id: ticket.order_id,
      type: "system",
      title: "Ticket hỗ trợ được cập nhật",
      message,
    });
    if (notifyError) console.error("Notifying ticket submitter failed", { ticketId, message: notifyError.message });
  } else if (closing && isMailConfigured()) {
    const { data: recipient } = await supabase.from("order_feedback_recipients")
      .select("recipient_email").eq("order_id", ticket.order_id).maybeSingle();
    if (recipient?.recipient_email) {
      try {
        await sendMail({
          to: recipient.recipient_email,
          subject: `Phản hồi phản ánh đơn ${trackingCode}`,
          text: message,
          html: `<p>Phản ánh của bạn về đơn <strong>${escapeHtml(trackingCode)}</strong> đã được cập nhật: <strong>${escapeHtml(TICKET_STATUS_LABEL[target])}</strong>.</p>${responseText ? `<p>${escapeHtml(responseText)}</p>` : ""}<p style="color:#6b7280;font-size:12px">Email tự động từ DeliverTrust.</p>`,
        });
      } catch (error) {
        console.error("Emailing ticket recipient failed", { ticketId, error: error instanceof Error ? error.message : error });
      }
    }
  }

  await writeAuditLog({
    userId: auth.userId,
    action: "TICKET_UPDATED",
    entityType: "order_feedback",
    entityId: ticketId,
    oldData: { status: ticket.status },
    newData: { status: target, response: responseText },
    request,
  });
  return ok({ id: ticketId, status: target });
}
