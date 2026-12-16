// Phát hiện đơn quá hạn, gửi email cảnh báo và khóa đơn.

import { requiresPrepayment } from "@/lib/shipping-payment";
import { looseDb } from "@/lib/correction-service";
import { escapeHtml } from "@/lib/invoice";
import { isMailConfigured, sendMail } from "@/lib/mailer";
import { relationValue } from "@/lib/order-ui";
import { estimateDeliveryDate, routeZone, type ZoneWarehouse } from "@/lib/tracking-estimate";

/** Số email tối đa gửi trong một lượt quét: giữ thời gian xử lý trong giới hạn máy chủ; phần còn lại gửi ở lượt sau. */
const MAX_EMAIL_ORDERS_PER_RUN = 15;
/** Số lần thử gửi thông báo tối đa. */
export const MAX_NOTICE_ATTEMPTS = 5;
/** Thời gian tối đa cho việc gửi email trong một lượt; phần còn lại để lượt sau. */
const SEND_BUDGET_MS = 30_000;
/** Hồ sơ đã được một lượt quét giữ chỗ để gửi; quá thời gian này coi như lượt đó đã chết và được gửi lại. */
const CLAIM_LEASE_MS = 10 * 60 * 1000;
/** Số đơn tối đa mỗi lượt quét. */
const MAX_ORDERS_PER_RUN = 1000;

/** Số lượng xử lý sau một lượt. */
export interface OverdueResult {
  detected: number;
  noticed: number;
  locked: number;
  closed: number;
  /** Chưa cấu hình SMTP nên chưa gửi email (và chưa đếm giờ khóa). */
  mailMissing: boolean;
}

/** Loại email: quá hạn hoặc đã khóa. */
export type OverdueEmailKind = "overdue" | "locked";

/** Định dạng thời gian theo giờ Việt Nam. */
function formatVietnamTime(iso: string): string {
  return new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
}

/** Soạn nội dung email quá hạn. */
export function buildOverdueEmail(
  kind: OverdueEmailKind,
  info: { trackingCode: string; dueAt: string; lockDueAt: string | null; trackingUrl: string | null },
): { subject: string; text: string; html: string } {
  const due = formatVietnamTime(info.dueAt);
  const lines = kind === "overdue"
    ? [
        `Đơn hàng ${info.trackingCode} đã quá thời hạn giao dự kiến (${due}) nhưng chưa được giao thành công.`,
        info.lockDueAt
          ? `Nếu đến ${formatVietnamTime(info.lockDueAt)} đơn vẫn chưa giao được, đơn sẽ bị tạm khóa để kiểm tra.`
          : "Chúng tôi đang kiểm tra và sẽ cập nhật sớm.",
        "Chúng tôi xin lỗi vì sự chậm trễ.",
      ]
    : [
        `Đơn hàng ${info.trackingCode} đã quá thời hạn giao dự kiến (${due}) và đã bị tạm khóa để kiểm tra.`,
        "Trong thời gian khóa, đơn tạm dừng giao. Đội vận hành sẽ liên hệ và đặt hạn giao mới khi mở khóa.",
        "Chúng tôi xin lỗi vì sự bất tiện.",
      ];
  const subject = kind === "overdue" ? `Đơn ${info.trackingCode} quá hạn giao` : `Đơn ${info.trackingCode} đã bị tạm khóa do quá hạn giao`;
  const link = info.trackingUrl ? `\nTra cứu hành trình: ${info.trackingUrl}` : "";
  const text = `${lines.join("\n")}${link}\n\nDeliverTrust`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111">${lines.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}${info.trackingUrl ? `<p><a href="${escapeHtml(info.trackingUrl)}">Tra cứu hành trình đơn hàng</a></p>` : ""}<p>DeliverTrust</p></div>`;
  return { subject, text, html };
}

/** Email người gửi (khách vãng lai, tài khoản hoặc liên hệ) và người nhận của đơn, đã loại trùng. */
export async function orderEmails(orderId: string): Promise<string[]> {
  const db = looseDb();
  const { data: order } = await db.from("orders")
    .select("sender_user_id, receiver_user_id, sender:contacts!orders_sender_id_fkey(email), receiver:contacts!orders_receiver_id_fkey(email)")
    .eq("id", orderId).maybeSingle();
  if (!order) return [];
  const emails: Array<string | null | undefined> = [
    (relationValue(order.sender) as { email: string | null } | null)?.email,
    (relationValue(order.receiver) as { email: string | null } | null)?.email,
  ];
  const { data: guest } = await db.from("guest_orders").select("sender_email").eq("order_id", orderId).maybeSingle();
  emails.push(guest?.sender_email);
  const userIds = [order.sender_user_id, order.receiver_user_id].filter(Boolean) as string[];
  if (userIds.length > 0) {
    const { data: users } = await db.from("users").select("email").in("id", userIds).eq("status", "active");
    for (const user of users ?? []) emails.push(user.email);
  }
  /** Các địa chỉ email hợp lệ. */
  const valid = emails.map((email) => email?.trim().toLowerCase()).filter((email): email is string => Boolean(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)));
  return [...new Set(valid)];
}

/** Gửi email riêng cho từng người nhận. */
async function sendToAll(recipients: string[], mail: { subject: string; text: string; html: string }): Promise<boolean> {
  let delivered = 0;
  // Gửi riêng từng người để người gửi và người nhận không thấy email của nhau.
  for (const to of recipients) {
    try {
      await sendMail({ to, ...mail });
      delivered += 1;
    } catch (error) {
      console.error("Gửi email quá hạn thất bại", error instanceof Error ? error.message : error);
    }
  }
  return delivered > 0;
}

/** Tạo đường dẫn tra cứu đơn. */
function trackingUrlFor(token: string | null | undefined): string | null {
  const base = process.env.NEXT_PUBLIC_APP_URL;
  return base && token ? `${base.replace(/\/+$/, "")}/tra-cuu/${encodeURIComponent(token)}` : null;
}

/** Đọc cài đặt dạng số. */
async function numberSetting(key: string, fallback: number): Promise<number> {
  const { data } = await looseDb().from("system_settings").select("value").eq("key", key).maybeSingle();
  const value = Number(data?.value);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Báo cho điều phối viên và quản trị viên. */
async function notifyStaff(orderId: string, title: string, message: string): Promise<void> {
  const db = looseDb();
  const [{ data: dispatchers }, { data: adminRole }] = await Promise.all([
    db.rpc("alert_recipient_ids", { p_order_id: orderId }),
    db.from("roles").select("id").eq("code", "ADMIN").maybeSingle(),
  ]);
  const ids = new Set<string>(((dispatchers ?? []) as Array<{ user_id: string }>).map((row) => row.user_id));
  if (adminRole) {
    const { data: admins } = await db.from("users").select("id").eq("role_id", adminRole.id).eq("status", "active");
    for (const admin of admins ?? []) ids.add(admin.id);
  }
  const { data: order } = await db.from("orders").select("sender_user_id").eq("id", orderId).maybeSingle();
  if (order?.sender_user_id) ids.add(order.sender_user_id);
  if (ids.size === 0) return;
  await db.from("notifications").insert([...ids].map((userId) => ({ user_id: userId, order_id: orderId, type: "delivery_abnormal", title, message })));
}

/**
 * Xử lý đơn quá hạn giao: mở hồ sơ, gửi email báo quá hạn, khóa đơn sau thời gian ân hạn kể từ lúc báo và gửi email khóa.
 * Chạy được nhiều lần; mỗi bước chỉ làm việc chưa làm. Chưa cấu hình SMTP thì chưa báo và chưa khóa đơn nào.
 */
export async function processOverdueOrders(now: Date = new Date()): Promise<OverdueResult> {
  const result: OverdueResult = { detected: 0, noticed: 0, locked: 0, closed: 0, mailMissing: false };
  const db = looseDb();
  const nowIso = now.toISOString();
  const startedAt = Date.now();
  /** Kiểm tra đã hết thời gian gửi của lượt này chưa. */
  const outOfTime = (): boolean => Date.now() - startedAt > SEND_BUDGET_MS;
  const claimExpired = new Date(now.getTime() - CLAIM_LEASE_MS).toISOString();

  // Đơn đã kết thúc (giao xong, hoàn, hủy) hoặc đang hoàn thì đóng hồ sơ: không còn gì để khóa.
  const { data: activeCases, error: activeError } = await db.from("order_overdue_cases")
    .select("id, order_id, orders(order_statuses(code, is_final))").is("unlocked_at", null).is("closed_at", null).limit(MAX_ORDERS_PER_RUN);
  if (activeError) throw new Error(activeError.message);
  const activeOrderIds = new Set<string>();
  const finishedCaseIds: string[] = [];
  for (const row of activeCases ?? []) {
    const order = relationValue(row.orders) as { order_statuses: { code: string; is_final: boolean } | { code: string; is_final: boolean }[] | null } | null;
    const status = relationValue(order?.order_statuses ?? null) as { code: string; is_final: boolean } | null;
    if (status?.is_final || status?.code === "RETURNING") finishedCaseIds.push(row.id);
    else activeOrderIds.add(row.order_id);
  }
  if (finishedCaseIds.length > 0) {
    const { error } = await db.from("order_overdue_cases").update({ closed_at: nowIso }).in("id", finishedCaseIds);
    if (error) throw new Error(error.message);
    result.closed = finishedCaseIds.length;
  }

  if ((await numberSetting("OVERDUE_LOCK_ENABLED", 1)) !== 1) return result;
  const graceHours = await numberSetting("OVERDUE_LOCK_GRACE_HOURS", 24);

  // 1) Mở hồ sơ cho đơn vừa quá hạn (kể cả đơn đã trễ từ trước).
  const { data: orders, error: orderError } = await db.from("orders")
    .select(`id, service_type, created_at, expected_delivery_date, shipping_fee_payer, shipping_payment_method, shipping_payment_status, order_statuses!inner(code, is_final),
      pickup_warehouse:warehouses!orders_pickup_warehouse_id_fkey(province, region_code),
      delivery_warehouse:warehouses!orders_delivery_warehouse_id_fkey(province, region_code)`)
    .eq("order_statuses.is_final", false)
    .order("created_at", { ascending: true })
    .limit(MAX_ORDERS_PER_RUN);
  if (orderError) throw new Error(orderError.message);
  const newCases: Array<{ order_id: string; due_at: string }> = [];
  for (const order of orders ?? []) {
    if (activeOrderIds.has(order.id)) continue;
    const status = relationValue(order.order_statuses) as { code: string } | null;
    if (status?.code === "RETURNING") continue;
    if (order.shipping_payment_status === "pending" && requiresPrepayment(order.shipping_fee_payer, order.shipping_payment_method)) continue;
    const zone = routeZone(relationValue(order.pickup_warehouse) as ZoneWarehouse | null, relationValue(order.delivery_warehouse) as ZoneWarehouse | null);
    const due = estimateDeliveryDate(order.created_at, order.service_type, order.expected_delivery_date, zone).date;
    if (due && Date.parse(due) < now.getTime()) newCases.push({ order_id: order.id, due_at: due });
  }
  for (const item of newCases) {
    const { error } = await db.from("order_overdue_cases").insert(item);
    if (!error) result.detected += 1;
    else if (error.code !== "23505") throw new Error(error.message);
  }

  // 2) Gửi email báo quá hạn; chỉ khi báo xong (hoặc đơn không có email nào) mới bắt đầu đếm giờ khóa.
  if (!isMailConfigured()) {
    result.mailMissing = true;
    return result;
  }
  const { data: pending, error: pendingError } = await db.from("order_overdue_cases")
    .select("id, order_id, due_at, notice_attempts, orders(tracking_code, public_tracking_token)")
    .in("notice_status", ["pending", "failed"]).lt("notice_attempts", MAX_NOTICE_ATTEMPTS)
    .is("unlocked_at", null).is("closed_at", null)
    .order("detected_at", { ascending: true }).limit(MAX_EMAIL_ORDERS_PER_RUN);
  if (pendingError) throw new Error(pendingError.message);
  for (const row of pending ?? []) {
    const order = relationValue(row.orders) as { tracking_code: string; public_tracking_token: string | null } | null;
    if (!order) continue;
    if (outOfTime()) break;
    // Giữ chỗ trước khi gửi: hai lượt quét chạy cùng lúc không gửi trùng email cho một đơn.
    const { data: claimed, error: claimError } = await db.from("order_overdue_cases")
      .update({ notice_claimed_at: nowIso })
      .eq("id", row.id).in("notice_status", ["pending", "failed"]).eq("notice_attempts", row.notice_attempts)
      .or(`notice_claimed_at.is.null,notice_claimed_at.lt.${claimExpired}`)
      .select("id").maybeSingle();
    if (claimError) throw new Error(claimError.message);
    if (!claimed) continue;
    const recipients = await orderEmails(row.order_id);
    const lockDueAt = new Date(now.getTime() + graceHours * 60 * 60 * 1000).toISOString();
    const sent = recipients.length > 0
      && await sendToAll(recipients, buildOverdueEmail("overdue", { trackingCode: order.tracking_code, dueAt: row.due_at, lockDueAt, trackingUrl: trackingUrlFor(order.public_tracking_token) }));
    const noticeStatus = recipients.length === 0 ? "no_email" : sent ? "sent" : "failed";
    // Gửi lỗi đủ số lần thì dừng thử nhưng vẫn đếm giờ khóa, và báo đội vận hành liên hệ khách bằng cách khác.
    const gaveUp = noticeStatus === "failed" && row.notice_attempts + 1 >= MAX_NOTICE_ATTEMPTS;
    const { error } = await db.from("order_overdue_cases").update({
      notice_claimed_at: null,
      notice_status: noticeStatus,
      notice_attempts: row.notice_attempts + 1,
      notice_sent_at: sent ? nowIso : null,
      notice_recipients: recipients.join(", ") || null,
      lock_due_at: noticeStatus === "failed" && !gaveUp ? null : lockDueAt,
    }).eq("id", row.id);
    if (error) throw new Error(error.message);
    if (gaveUp) {
      await notifyStaff(row.order_id, `Đơn ${order.tracking_code}: không gửi được email quá hạn`,
        `Đã thử gửi email ${MAX_NOTICE_ATTEMPTS} lần không thành công. Hãy liên hệ khách trực tiếp. Đơn sẽ bị khóa lúc ${formatVietnamTime(lockDueAt)} nếu chưa giao.`);
    }
    if (noticeStatus !== "failed") {
      result.noticed += 1;
      await notifyStaff(row.order_id, `Đơn ${order.tracking_code} quá hạn giao`,
        `Đơn ${order.tracking_code} đã quá hạn giao. ${noticeStatus === "no_email" ? "Đơn không có email để báo khách." : "Đã gửi email cho khách."} Đơn sẽ bị khóa lúc ${formatVietnamTime(lockDueAt)} nếu chưa giao.`);
    }
  }

  // 3) Hết thời gian ân hạn mà chưa giao thì khóa.
  const { data: due, error: dueError } = await db.from("order_overdue_cases")
    .select("id, order_id, due_at, orders(tracking_code, public_tracking_token)")
    .is("locked_at", null).is("unlocked_at", null).is("closed_at", null).lte("lock_due_at", nowIso)
    .order("lock_due_at", { ascending: true }).limit(MAX_EMAIL_ORDERS_PER_RUN);
  if (dueError) throw new Error(dueError.message);
  for (const row of due ?? []) {
    const order = relationValue(row.orders) as { tracking_code: string; public_tracking_token: string | null } | null;
    if (!order) continue;
    if (outOfTime()) break;
    const { data: locked, error } = await db.from("order_overdue_cases").update({ locked_at: nowIso }).eq("id", row.id).is("locked_at", null).select("id").maybeSingle();
    if (error) throw new Error(error.message);
    if (!locked) continue;
    result.locked += 1;
    const recipients = await orderEmails(row.order_id);
    const sent = recipients.length > 0
      && await sendToAll(recipients, buildOverdueEmail("locked", { trackingCode: order.tracking_code, dueAt: row.due_at, lockDueAt: null, trackingUrl: trackingUrlFor(order.public_tracking_token) }));
    await db.from("order_overdue_cases").update({ lock_email_status: recipients.length === 0 ? "no_email" : sent ? "sent" : "failed" }).eq("id", row.id);
    await notifyStaff(row.order_id, `Đơn ${order.tracking_code} đã bị khóa do quá hạn`,
      `Đơn ${order.tracking_code} đã bị khóa: tạm dừng phân công và giao hàng. Admin mở khóa ở menu Đơn bị khóa.`);
  }
  return result;
}
