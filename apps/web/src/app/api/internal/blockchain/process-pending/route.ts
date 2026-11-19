import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { BlockchainTransactionStatus } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import {
  dispatchPendingBlockchainEvent,
  validatePendingBlockchainEvent,
} from "@/lib/blockchain/dispatch-pending";
import {
  isBlockchainWriteEnabled,
  isManualDispatchOnlyEnabled,
} from "@/lib/blockchain/queue-event";
import {
  reconcileSubmittingBlockchainEvents,
  type BlockchainReconciliationResult,
} from "@/lib/blockchain/reconcile-submitting";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

const MAX_CANDIDATES_PER_RUN = 100;
const WORKER_NAME = "pending_events";

interface WorkerCursor {
  cursor_created_at: string | null;
  cursor_event_id: string | null;
}

interface PendingCandidate {
  id: string;
  created_at: string;
}

type SupabaseClient = ReturnType<typeof getSupabaseServiceClient>;

function hasValidWorkerSecret(request: NextRequest, configuredSecret: string): boolean {
  const providedSecret = request.headers.get("x-blockchain-worker-secret");
  if (!providedSecret) return false;

  const provided = Buffer.from(providedSecret);
  const expected = Buffer.from(configuredSecret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

async function loadPendingCandidates(
  supabase: SupabaseClient,
  cursor: WorkerCursor,
): Promise<{ candidates: PendingCandidate[] | null; error: unknown }> {
  if (cursor.cursor_created_at === null && cursor.cursor_event_id === null) {
    const { data, error } = await supabase
      .from("blockchain_events")
      .select("id, created_at")
      .eq("tx_status", BlockchainTransactionStatus.PENDING)
      .is("transaction_hash", null)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(MAX_CANDIDATES_PER_RUN);
    return { candidates: data, error };
  }

  if (cursor.cursor_created_at === null || cursor.cursor_event_id === null) {
    return { candidates: null, error: new Error("Blockchain Worker cursor is incomplete") };
  }

  const { data: sameTimestamp, error: sameTimestampError } = await supabase
    .from("blockchain_events")
    .select("id, created_at")
    .eq("tx_status", BlockchainTransactionStatus.PENDING)
    .is("transaction_hash", null)
    .eq("created_at", cursor.cursor_created_at)
    .gt("id", cursor.cursor_event_id)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(MAX_CANDIDATES_PER_RUN);
  if (sameTimestampError) return { candidates: null, error: sameTimestampError };

  const candidates = [...(sameTimestamp ?? [])];
  const remaining = MAX_CANDIDATES_PER_RUN - candidates.length;
  if (remaining > 0) {
    const { data: later, error: laterError } = await supabase
      .from("blockchain_events")
      .select("id, created_at")
      .eq("tx_status", BlockchainTransactionStatus.PENDING)
      .is("transaction_hash", null)
      .gt("created_at", cursor.cursor_created_at)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(remaining);
    if (laterError) return { candidates: null, error: laterError };
    candidates.push(...(later ?? []));
  }

  return { candidates, error: null };
}

async function compareAndSetWorkerCursor(
  supabase: SupabaseClient,
  expected: WorkerCursor,
  next: WorkerCursor,
): Promise<{ updated: boolean; error: unknown }> {
  let update = supabase
    .from("blockchain_worker_cursors")
    .update({
      cursor_created_at: next.cursor_created_at,
      cursor_event_id: next.cursor_event_id,
      updated_at: new Date().toISOString(),
    })
    .eq("worker_name", WORKER_NAME);

  if (expected.cursor_created_at === null && expected.cursor_event_id === null) {
    update = update
      .is("cursor_created_at", null)
      .is("cursor_event_id", null);
  } else if (expected.cursor_created_at !== null && expected.cursor_event_id !== null) {
    update = update
      .eq("cursor_created_at", expected.cursor_created_at)
      .eq("cursor_event_id", expected.cursor_event_id);
  } else {
    return { updated: false, error: new Error("Blockchain Worker cursor is incomplete") };
  }

  const { data, error } = await update.select("worker_name").maybeSingle();
  return { updated: data !== null, error };
}

function cursorConflictResponse(checked: number) {
  return ok({
    status: "cursor_conflict",
    processed: 0,
    checked,
    retryable: true,
  });
}

/**
 * POST /api/internal/blockchain/process-pending
 *
 * Processes at most one pending Outbox event. This endpoint is intentionally
 * not scheduled or exposed through ADMIN authentication.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const configuredSecret = process.env.BLOCKCHAIN_WORKER_SECRET;
  if (!configuredSecret?.trim()) {
    return fail("Blockchain Worker is not configured.", 503);
  }
  if (!hasValidWorkerSecret(request, configuredSecret)) {
    return fail("Unauthorized", 401);
  }

  let reconciliation: BlockchainReconciliationResult;
  try {
    reconciliation = await reconcileSubmittingBlockchainEvents();
  } catch (reconciliationError) {
    console.error("Blockchain reconciliation failed before Worker processing", {
      reconciliationError,
    });
    return fail("Không thể đối soát Blockchain events đang submitting.", 500);
  }
  if (reconciliation.infrastructureError) {
    return NextResponse.json({
      success: false,
      error: reconciliation.infrastructureError.message,
      data: { status: "reconciliation_unavailable", reconciliation },
    }, { status: reconciliation.infrastructureError.httpStatus });
  }

  if (
    reconciliation.remainingSubmittingWithHash !== 0
    || reconciliation.submittingWithoutHash.count !== 0
    || reconciliation.summary.pending > 0
    || reconciliation.summary.errors > 0
    || reconciliation.summary.unknown > 0
  ) {
    return ok({
      status: "reconciliation_required",
      processed: 0,
      reconciliation,
    });
  }

  if (!isBlockchainWriteEnabled()) {
    return ok({ status: "disabled", processed: 0, reconciliation });
  }
  if (isManualDispatchOnlyEnabled()) {
    return NextResponse.json({
      success: false,
      error: "Blockchain dispatch is restricted to manual mode.",
      data: { status: "manual_dispatch_only", processed: 0, reconciliation },
    }, { status: 409 });
  }

  const supabase = getSupabaseServiceClient();
  const { data: cursorRow, error: cursorError } = await supabase
    .from("blockchain_worker_cursors")
    .select("cursor_created_at, cursor_event_id")
    .eq("worker_name", WORKER_NAME)
    .single();
  if (cursorError || !cursorRow) {
    console.error("Loading Blockchain Worker cursor failed", {
      cursorError: cursorError ?? "Cursor row was not returned",
    });
    return fail("Không thể tải tiến độ Blockchain Worker.", 500);
  }

  let cursor: WorkerCursor = cursorRow;
  const candidateLookup = await loadPendingCandidates(supabase, cursor);
  if (candidateLookup.error || !candidateLookup.candidates) {
    console.error("Loading pending Blockchain Outbox candidates failed", {
      error: candidateLookup.error ?? "Candidate query returned no result",
    });
    return fail("Không thể tải Blockchain Outbox đang chờ.", 500);
  }
  const events = candidateLookup.candidates;

  let checked = 0;
  const integrityFailures: string[] = [];

  if (events.length === 0) {
    if (cursor.cursor_event_id !== null) {
      const reset = await compareAndSetWorkerCursor(supabase, cursor, {
        cursor_created_at: null,
        cursor_event_id: null,
      });
      if (reset.error) {
        console.error("Resetting Blockchain Worker cursor failed", { error: reset.error });
        return fail("Không thể quay tiến độ Blockchain Worker về đầu hàng đợi.", 500);
      }
      if (!reset.updated) return cursorConflictResponse(checked);
    }

    return ok({
      status: cursor.cursor_event_id === null ? "idle" : "cursor_reset",
      processed: 0,
      checked,
      candidateLimit: MAX_CANDIDATES_PER_RUN,
      retryable: cursor.cursor_event_id !== null,
    });
  }

  for (const event of events) {
    checked += 1;
    const validation = await validatePendingBlockchainEvent(event.id);

    if (validation.status === 422) {
      integrityFailures.push(event.id);
      console.error("Skipping Blockchain event that failed integrity validation", {
        eventId: event.id,
      });
    }
    if (
      !validation.ok
      && validation.status !== 404
      && validation.status !== 409
      && validation.status !== 422
    ) {
      return validation;
    }

    const nextCursor = {
      cursor_created_at: event.created_at,
      cursor_event_id: event.id,
    };
    const advance = await compareAndSetWorkerCursor(supabase, cursor, nextCursor);
    if (advance.error) {
      console.error("Advancing Blockchain Worker cursor failed", {
        eventId: event.id,
        error: advance.error,
      });
      return fail("Không thể lưu tiến độ Blockchain Worker.", 500);
    }
    if (!advance.updated) return cursorConflictResponse(checked);
    cursor = nextCursor;

    if (validation.ok) {
      const dispatchResponse = await dispatchPendingBlockchainEvent(event.id, {
        submissionOnly: true,
      });
      if (dispatchResponse.status === 422) {
        integrityFailures.push(event.id);
        console.error("Dispatch boundary rejected Blockchain event integrity", {
          eventId: event.id,
        });
        continue;
      }
      if (dispatchResponse.status === 404 || dispatchResponse.status === 409) continue;

      if (integrityFailures.length === 0) return dispatchResponse;

      try {
        const payload: unknown = await dispatchResponse.clone().json();
        if (isRecord(payload)) {
          const data = isRecord(payload.data) ? payload.data : {};
          return NextResponse.json({
            ...payload,
            data: {
              ...data,
              checked,
              candidateLimit: MAX_CANDIDATES_PER_RUN,
              integrityFailures,
            },
          }, { status: dispatchResponse.status });
        }
        console.error("Could not attach worker integrity warnings to dispatch response", {
          eventIds: integrityFailures,
        });
      } catch (responseError) {
        console.error("Could not read dispatch response after candidate integrity failures", {
          eventIds: integrityFailures,
          responseError,
        });
      }
      return dispatchResponse;
    }
  }

  const candidateLimitReached = checked === MAX_CANDIDATES_PER_RUN;
  if (!candidateLimitReached) {
    const reset = await compareAndSetWorkerCursor(supabase, cursor, {
      cursor_created_at: null,
      cursor_event_id: null,
    });
    if (reset.error) {
      console.error("Resetting Blockchain Worker cursor failed", { error: reset.error });
      return fail("Không thể quay tiến độ Blockchain Worker về đầu hàng đợi.", 500);
    }
    if (!reset.updated) return cursorConflictResponse(checked);
  }

  const status = candidateLimitReached
    ? "candidate_limit_reached"
    : integrityFailures.length > 0
      ? "integrity_rejected"
      : "cursor_reset";

  return ok({
    status,
    processed: 0,
    checked,
    candidateLimit: MAX_CANDIDATES_PER_RUN,
    candidateLimitReached,
    retryable: checked > 0,
    integrityFailures,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
