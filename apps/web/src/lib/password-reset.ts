// Token đặt lại mật khẩu.

import { createHash } from "node:crypto";

/** Tên cookie giữ token. */
export const PASSWORD_RESET_COOKIE = "delivertrust_password_reset";
/** Thời hạn token (10 phút). */
export const PASSWORD_RESET_TOKEN_TTL_SECONDS = 10 * 60;

/** Băm token trước khi lưu. */
export function hashPasswordResetToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
