// Quản trị viên ghi mốc thay nhân viên: bắt buộc nêu lý do và đánh dấu "ghi thay".

import { RoleCode } from "@delivery/shared";

export const MIN_OVERRIDE_REASON = 20;
export const MAX_OVERRIDE_REASON = 300;
export const ADMIN_OVERRIDE_MARK = "[Admin ghi thay]";

export type AdminOverride =
  | { ok: true; reason: string | null }
  | { ok: false; error: string };

/** Vai trò khác Admin không cần lý do; Admin phải nêu lý do đủ dài. */
export function checkAdminOverride(roleCode: RoleCode, rawReason: string | undefined): AdminOverride {
  if (roleCode !== RoleCode.ADMIN) return { ok: true, reason: null };
  const reason = rawReason?.trim() ?? "";
  if (reason.length < MIN_OVERRIDE_REASON) {
    return { ok: false, error: `Quản trị viên ghi thay phải nêu lý do (ít nhất ${MIN_OVERRIDE_REASON} ký tự).` };
  }
  if (reason.length > MAX_OVERRIDE_REASON) {
    return { ok: false, error: `Lý do ghi thay tối đa ${MAX_OVERRIDE_REASON} ký tự.` };
  }
  return { ok: true, reason };
}

/** Gắn dấu "ghi thay" vào ghi chú của mốc khi có lý do ghi thay. */
export function markOverrideNote(note: string | null, overrideReason: string | null): string | null {
  if (!overrideReason) return note;
  return note ? `${ADMIN_OVERRIDE_MARK} ${note}` : ADMIN_OVERRIDE_MARK;
}
