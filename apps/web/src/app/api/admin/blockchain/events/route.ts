// API /api/admin/blockchain/events: Danh sách sự kiện blockchain cho trang quản trị.

import type { NextRequest } from "next/server";
import { BlockchainTransactionStatus, RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Số dòng mỗi trang mặc định. */
const DEFAULT_PAGE_SIZE = 10;
/** Giới hạn vị trí phân trang. */
const MAX_OFFSET = 1_000_000;
/** Các trạng thái giao dịch hợp lệ để lọc. */
const EVENT_STATUSES = [
  BlockchainTransactionStatus.PENDING,
  BlockchainTransactionStatus.SUBMITTING,
  BlockchainTransactionStatus.CONFIRMED,
  BlockchainTransactionStatus.FAILED,
] as const;

/** Thông tin đơn kèm theo sự kiện. */
interface OrderReference {
  tracking_code: string;
}

/** Sự kiện blockchain đọc từ database. */
interface BlockchainEventReference {
  id: string;
  order_id: string;
  event_type: string;
  tx_status: string;
  transaction_hash: string | null;
  block_number: number | null;
  created_at: string;
  orders: OrderReference | OrderReference[] | null;
}

/** GET /api/admin/blockchain/events — paginated Outbox rows and actual status counts. */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const searchParams = new URL(request.url).searchParams;
  const offsetText = searchParams.get("offset") ?? "0";
  const offset = Number(offsetText);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > MAX_OFFSET) {
    return fail("offset phải là số nguyên không âm hợp lệ.", 400);
  }

  const pageSize = Number(searchParams.get("pageSize") ?? DEFAULT_PAGE_SIZE);
  if (pageSize !== 5 && pageSize !== 10) {
    return fail("pageSize phải là 5 hoặc 10.", 400);
  }

  const status = searchParams.get("status");
  if (
    status
    && status !== "all"
    && !EVENT_STATUSES.some((eventStatus) => eventStatus === status)
  ) {
    return fail("Trạng thái Blockchain event không hợp lệ.", 400);
  }

  const trackingCodeInput = searchParams.get("trackingCode")?.trim() ?? "";
  if (trackingCodeInput && !/^[A-Za-z0-9-]{8,40}$/.test(trackingCodeInput)) {
    return fail("Mã vận đơn không hợp lệ.", 400);
  }
  const trackingCode = trackingCodeInput.toUpperCase();

  const supabase = getSupabaseServiceClient();
  let eventQuery = supabase
    .from("blockchain_events")
    .select(
      "id, order_id, event_type, tx_status, transaction_hash, block_number, created_at, orders!inner(tracking_code)",
      { count: "exact" },
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + pageSize - 1);
  if (status && status !== "all") eventQuery = eventQuery.eq("tx_status", status);
  if (trackingCode) eventQuery = eventQuery.eq("orders.tracking_code", trackingCode);

  const [eventResult, ...countResults] = await Promise.all([
    eventQuery,
    ...EVENT_STATUSES.map((eventStatus) => supabase
      .from("blockchain_events")
      .select("id", { count: "exact", head: true })
      .eq("tx_status", eventStatus)),
  ]);
  if (eventResult.error || eventResult.count === null || countResults.some((result) => result.error || result.count === null)) {
    console.error("Loading Blockchain events for ADMIN failed", {
      eventError: eventResult.error,
      countErrors: countResults.map((result) => result.error).filter(Boolean),
    });
    return fail("Không thể tải danh sách Blockchain events.", 500);
  }

  const pending = countResults[0]?.count;
  const submitting = countResults[1]?.count;
  const confirmed = countResults[2]?.count;
  const failed = countResults[3]?.count;
  if (
    pending === null || pending === undefined
    || submitting === null || submitting === undefined
    || confirmed === null || confirmed === undefined
    || failed === null || failed === undefined
  ) {
    console.error("Blockchain event status counts were incomplete", { countResults });
    return fail("Không thể tải tổng hợp trạng thái Blockchain events.", 500);
  }
  /** Sự kiện đã đổi sang dạng trả cho giao diện. */
  const events = ((eventResult.data ?? []) as BlockchainEventReference[]).map((event) => {
    const order = Array.isArray(event.orders) ? event.orders[0] : event.orders;
    return {
      id: event.id,
      order_id: event.order_id,
      tracking_code: order?.tracking_code ?? null,
      event_type: event.event_type,
      tx_status: event.tx_status,
      transaction_hash: event.transaction_hash,
      block_number: event.block_number,
      created_at: event.created_at,
    };
  });

  const response = ok({
    events,
    counts: { pending, submitting, confirmed, failed },
    offset,
    pageSize,
    total: eventResult.count,
    hasMore: offset + events.length < eventResult.count,
  });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
