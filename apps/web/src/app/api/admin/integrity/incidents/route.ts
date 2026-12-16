// API /api/admin/integrity/incidents: Danh sách sự cố toàn vẹn dữ liệu.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";
import type { IncidentItem } from "@/lib/data-corrections";
import { relationValue } from "@/lib/order-ui";

/** Số dòng mỗi trang. */
const PAGE_SIZE = 20;
/** "unresolved" = mọi sự cố Admin chưa ghi nhận, gồm cả sự cố đã được sửa dữ liệu lại như cũ. */
const STATUSES = ["unresolved", "open", "reverted", "acknowledged", "all"];

/** GET /api/admin/integrity/incidents — sổ sự cố toàn vẹn dữ liệu (chỉ Admin). Sự cố không bao giờ bị xóa. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);
  const page = Math.max(1, Math.min(10000, Number(request.nextUrl.searchParams.get("page")) || 1));
  const status = request.nextUrl.searchParams.get("status") ?? "unresolved";
  if (!STATUSES.includes(status)) return fail("Trạng thái không hợp lệ", 400);

  let query = looseDb().from("data_integrity_incidents")
    .select(`id, order_id, tracking_code, finding_code, event_type, severity, message, diffs, status, recurrence, first_detected_at, last_detected_at,
      reverted_at, acknowledged_at, acknowledge_note, acknowledger:users!data_integrity_incidents_acknowledged_by_fkey(full_name)`, { count: "exact" })
    .order("last_detected_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (status === "unresolved") query = query.in("status", ["open", "reverted"]);
  else if (status !== "all") query = query.eq("status", status);
  const { data, error, count } = await query;
  if (error) return fail(error.message, 500);

  /** Danh sách đã đổi sang dạng trả cho giao diện. */
  const items: IncidentItem[] = (data ?? []).map((row) => ({
    id: row.id,
    orderId: row.order_id,
    trackingCode: row.tracking_code,
    findingCode: row.finding_code,
    eventType: row.event_type,
    severity: row.severity,
    message: row.message,
    diffs: row.diffs ?? [],
    status: row.status,
    recurrence: row.recurrence,
    firstDetectedAt: row.first_detected_at,
    lastDetectedAt: row.last_detected_at,
    revertedAt: row.reverted_at,
    acknowledgedByName: relationValue(row.acknowledger)?.full_name ?? null,
    acknowledgedAt: row.acknowledged_at,
    acknowledgeNote: row.acknowledge_note,
  }));
  return ok({ items, total: count ?? 0, page, pageSize: PAGE_SIZE });
}
