// API /api/admin/blockchain/dispatch-pending: ADMIN gửi thủ công các sự kiện đang chờ lên blockchain.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail } from "@/lib/api-response";
import { dispatchPendingBlockchainEvent } from "@/lib/blockchain/dispatch-pending";
import { MANUAL_DISPATCH_CONTEXT } from "@/lib/blockchain/queue-event";

/** Kiểm tra mã sự kiện cần gửi. */
const REQUEST_SCHEMA = z.object({ eventId: z.string().uuid() });

/**
 * POST /api/admin/blockchain/dispatch-pending
 *
 * Manually dispatches one materialized blockchain outbox row selected by eventId.
 */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail("Request body không hợp lệ.", 400);
  }
  const parsedBody = REQUEST_SCHEMA.safeParse(body);
  if (!parsedBody.success) {
    return fail("eventId phải là UUID hợp lệ.", 400);
  }

  return dispatchPendingBlockchainEvent(parsedBody.data.eventId, {
    authorization: MANUAL_DISPATCH_CONTEXT,
  });
}
