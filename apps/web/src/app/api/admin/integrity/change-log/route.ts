// API /api/admin/integrity/change-log: Nhật ký thay đổi dữ liệu và kết quả kiểm tra chuỗi nhật ký.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";

/** Số dòng mỗi trang. */
const PAGE_SIZE = 20;

/**
 * GET /api/admin/integrity/change-log — kiểm tra xích băm của nhật ký thay đổi và trả các dòng gần nhất (chỉ Admin).
 * Xích bị đứt nghĩa là nhật ký đã bị sửa hoặc xóa dòng.
 */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);
  const page = Math.max(1, Math.min(10000, Number(request.nextUrl.searchParams.get("page")) || 1));
  const db = looseDb();

  const [verification, entries] = await Promise.all([
    db.rpc("verify_data_change_log"),
    db.from("data_change_log")
      .select("seq, table_name, row_id, order_id, operation, changed_columns, old_data, new_data, source, db_user, correction_id, created_at", { count: "exact" })
      .order("seq", { ascending: false })
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
  ]);
  if (verification.error) return fail(verification.error.message, 500);
  if (entries.error) return fail(entries.error.message, 500);
  const check = (verification.data as Array<{ ok: boolean; checked: number; broken_seq: number | null }> | null)?.[0];
  return ok({
    chain: { ok: check?.ok ?? true, checked: Number(check?.checked ?? 0), brokenSeq: check?.broken_seq ?? null },
    items: entries.data ?? [],
    total: entries.count ?? 0,
    page,
    pageSize: PAGE_SIZE,
  });
}
