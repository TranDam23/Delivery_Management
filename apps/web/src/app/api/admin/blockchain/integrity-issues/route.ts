// API /api/admin/blockchain/integrity-issues: Danh sách sự kiện có payload không khớp mã băm.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Số dòng mỗi trang. */
const PAGE_SIZE = 50;

/** Sự kiện blockchain đọc từ database. */
interface BlockchainEventReference {
  id: string;
  order_id: string;
  event_type: string;
  tx_status: string;
}

/** Thông tin đơn kèm theo sự kiện. */
interface OrderReference {
  id: string;
  tracking_code: string;
}

/** GET /api/admin/blockchain/integrity-issues — read-only integrity failures. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const offsetText = new URL(request.url).searchParams.get("offset") ?? "0";
  const offset = Number(offsetText);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    return fail("offset phải là số nguyên không âm.", 400);
  }

  const supabase = getSupabaseServiceClient();
  const { data: issueRows, count, error: issuesError } = await supabase
    .from("blockchain_event_integrity_issues")
    .select(
      "event_id, stored_event_data_hash, computed_event_data_hash, reason, last_detected_at",
      { count: "exact" },
    )
    .order("last_detected_at", { ascending: false })
    .order("event_id", { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1);

  if (issuesError || count === null) {
    console.error("Loading Blockchain integrity issues for ADMIN failed", {
      issuesError: issuesError ?? "Issue count was not returned",
    });
    return fail("Không thể tải các Blockchain event lỗi integrity.", 500);
  }

  /** Mã các sự kiện có sai lệch. */
  const eventIds = (issueRows ?? []).map((issue) => issue.event_id);
  const { data: eventRows, error: eventsError } = eventIds.length > 0
    ? await supabase
      .from("blockchain_events")
      .select("id, order_id, event_type, tx_status")
      .in("id", eventIds)
    : { data: [], error: null };

  if (eventsError) {
    console.error("Loading Blockchain event details for integrity issues failed", {
      eventsError,
    });
    return fail("Không thể tải chi tiết Blockchain event lỗi integrity.", 500);
  }

  const events = (eventRows ?? []) as BlockchainEventReference[];
  const orderIds = [...new Set(events.map((event) => event.order_id))];
  const { data: orderRows, error: ordersError } = orderIds.length > 0
    ? await supabase
      .from("orders")
      .select("id, tracking_code")
      .in("id", orderIds)
    : { data: [], error: null };

  if (ordersError) {
    console.error("Loading order tracking codes for integrity issues failed", {
      ordersError,
    });
    return fail("Không thể tải mã đơn của Blockchain event lỗi integrity.", 500);
  }

  const eventById = new Map(events.map((event) => [event.id, event]));
  const orderById = new Map(((orderRows ?? []) as OrderReference[]).map((order) => [order.id, order]));
  /** Danh sách sai lệch kèm thông tin đơn. */
  const issues = (issueRows ?? []).map((issue) => {
    const event = eventById.get(issue.event_id);
    const order = event ? orderById.get(event.order_id) : null;
    return {
      ...issue,
      order_id: event?.order_id ?? null,
      tracking_code: order?.tracking_code ?? null,
      event_type: event?.event_type ?? null,
      tx_status: event?.tx_status ?? null,
    };
  });

  return ok({
    issues,
    offset,
    pageSize: PAGE_SIZE,
    hasMore: offset + issues.length < count,
    total: count,
  });
}
