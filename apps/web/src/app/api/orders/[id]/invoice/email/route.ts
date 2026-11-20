import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getAuthFromRequest } from "@/lib/auth";
import { ok, fail } from "@/lib/api-response";
import { checkOrderViewAccess } from "@/lib/order-access";
import { writeAuditLog } from "@/lib/audit";
import { takePublicLookupSlot } from "@/lib/public-lookup-limit";
import { invoiceEmailSubject, loadInvoice, renderInvoiceEmailHtml, renderInvoiceEmailText } from "@/lib/invoice";
import { isMailConfigured, sendMail } from "@/lib/mailer";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const bodySchema = z.object({
  to: z.string().trim().toLowerCase().email("Email nhận hóa đơn không hợp lệ.").max(254),
}).strict();

/**
 * POST /api/orders/:id/invoice/email — gửi hóa đơn về email.
 * Khách chỉ gửi được về email tài khoản của mình hoặc email người gửi/nhận ghi trên đơn,
 * để không bị lợi dụng gửi thư tới địa chỉ tùy ý. Điều phối viên và admin nhập email bất kỳ.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.CUSTOMER && auth.roleCode !== RoleCode.DISPATCHER && auth.roleCode !== RoleCode.ADMIN) {
    return fail("Forbidden", 403);
  }
  if (!isMailConfigured()) return fail("Hệ thống chưa cấu hình dịch vụ gửi email.", 503);

  const parsedOrderId = z.string().uuid().safeParse((await params).id);
  if (!parsedOrderId.success) return fail("Mã đơn hàng không hợp lệ.", 400);
  const orderId = parsedOrderId.data.toLowerCase();

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", 400);
  const recipient = parsed.data.to;

  const supabase = getSupabaseServiceClient();
  const access = await checkOrderViewAccess(supabase, auth, orderId);
  if (!access.allowed) return fail(access.error, access.status);

  if (auth.roleCode === RoleCode.CUSTOMER) {
    const [{ data: account }, { data: order }] = await Promise.all([
      supabase.from("users").select("email").eq("id", auth.userId).maybeSingle(),
      supabase.from("orders")
        .select("sender:contacts!orders_sender_id_fkey(email), receiver:contacts!orders_receiver_id_fkey(email)")
        .eq("id", orderId).maybeSingle(),
    ]);
    const sender = Array.isArray(order?.sender) ? order?.sender[0] : order?.sender;
    const receiver = Array.isArray(order?.receiver) ? order?.receiver[0] : order?.receiver;
    const allowed = [account?.email, sender?.email, receiver?.email]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.trim().toLowerCase());
    if (!allowed.includes(recipient)) {
      return fail("Chỉ gửi được hóa đơn về email tài khoản của bạn hoặc email người gửi/người nhận của đơn này.", 403);
    }
  }

  const slot = await takePublicLookupSlot(request, {
    scope: "invoice-email", limit: 5, windowSeconds: 600, subject: auth.userId,
  });
  if (slot === "unavailable") return fail("Dịch vụ gửi hóa đơn tạm thời chưa sẵn sàng.", 503);
  if (slot === "limited") return fail("Bạn gửi hóa đơn quá nhiều lần. Vui lòng thử lại sau ít phút.", 429);

  let invoice;
  try {
    invoice = await loadInvoice(supabase, orderId);
  } catch (error) {
    console.error("Loading invoice for email failed", { orderId, error });
    return fail("Không thể tải hóa đơn.", 500);
  }
  if (!invoice) return fail("Không tìm thấy đơn hàng.", 404);

  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  const trackingUrl = appUrl ? `${appUrl}/tra-cuu/${encodeURIComponent(invoice.trackingCode)}` : null;
  try {
    await sendMail({
      to: recipient,
      subject: invoiceEmailSubject(invoice),
      html: renderInvoiceEmailHtml(invoice, trackingUrl),
      text: renderInvoiceEmailText(invoice, trackingUrl),
    });
  } catch (error) {
    console.error("Sending invoice email failed", { orderId, error: error instanceof Error ? error.message : error });
    return fail("Không gửi được email. Vui lòng kiểm tra cấu hình SMTP hoặc thử lại sau.", 502);
  }

  await writeAuditLog({
    userId: auth.userId,
    action: "INVOICE_EMAILED",
    entityType: "order",
    entityId: orderId,
    newData: { to: recipient, invoiceNumber: invoice.invoiceNumber },
    request,
  });
  return ok({ sent: true, to: recipient });
}
