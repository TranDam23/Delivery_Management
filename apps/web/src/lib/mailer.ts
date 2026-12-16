// Gửi email qua SMTP.

import nodemailer from "nodemailer";

/**
 * Gửi email qua SMTP bất kỳ (Gmail với App Password, Brevo, Mailtrap...), cấu hình bằng biến môi trường:
 * SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_SECURE (tùy chọn), MAIL_FROM (tùy chọn).
 */
export function isMailConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

/** Nội dung một email. */
export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}

/** Gửi email; báo lỗi nếu chưa cấu hình SMTP. */
export async function sendMail(message: MailMessage): Promise<void> {
  if (!isMailConfigured()) throw new Error("MAIL_NOT_CONFIGURED");
  const port = Number(process.env.SMTP_PORT ?? "587");
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    // Cổng 465 dùng TLS ngay từ đầu; 587 nâng cấp bằng STARTTLS.
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await transporter.sendMail({
    from: process.env.MAIL_FROM || `DeliverTrust <${process.env.SMTP_USER}>`,
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
    attachments: message.attachments,
  });
}
