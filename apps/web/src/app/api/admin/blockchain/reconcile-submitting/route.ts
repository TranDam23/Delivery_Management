// API /api/admin/blockchain/reconcile-submitting: Đối soát receipt cho các sự kiện đã gửi.

import type { NextRequest } from "next/server";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import {
  reconcileSubmittingBlockchainEvents,
  type BlockchainReconciliationResult,
} from "@/lib/blockchain/reconcile-submitting";

/**
 * POST /api/admin/blockchain/reconcile-submitting
 *
 * Reads Polygon Amoy receipts for at most ten submitting events. This endpoint
 * never submits or retries a transaction.
 */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  let result: BlockchainReconciliationResult;
  try {
    result = await reconcileSubmittingBlockchainEvents();
  } catch (reconciliationError) {
    console.error("Blockchain reconciliation failed unexpectedly", { reconciliationError });
    return fail("Không thể đối soát Blockchain events đang submitting.", 500);
  }
  if (result.infrastructureError) {
    return fail(result.infrastructureError.message, result.infrastructureError.httpStatus);
  }

  return ok({
    status: "processed",
    ...result.summary,
    events: result.events,
    submittingWithoutHash: result.submittingWithoutHash,
    remainingSubmittingWithHash: result.remainingSubmittingWithHash,
  });
}
