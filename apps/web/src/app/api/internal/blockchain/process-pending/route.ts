// API /api/internal/blockchain/process-pending: Worker gửi và đối soát các sự kiện đang chờ.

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
import { autoRecoverHashlessSubmittingEvents, type RecoveryOutcome } from "@/lib/blockchain/recover-stuck";
import { decideDrainStep, isWaitingForReceipt } from "@/lib/blockchain/worker-drain";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Số sự kiện tối đa xét mỗi lượt. */
const MAX_CANDIDATES_PER_RUN = 100;
/** Tên worker trong bảng lưu tiến độ. */
const WORKER_NAME = "pending_events";

/** Vị trí worker đang quét tới. */
interface WorkerCursor {
  cursor_created_at: string | null;
  cursor_event_id: string | null;
}

/** Sự kiện đang chờ được xét. */
interface PendingCandidate {
  id: string;
  created_at: string;
}

/** Kiểu client Supabase. */
type SupabaseClient = ReturnType<typeof getSupabaseServiceClient>;

/** Kiểm tra khóa bí mật của worker. */
function hasValidWorkerSecret(request: NextRequest, configuredSecret: string): boolean {
  const providedSecret = request.headers.get("x-blockchain-worker-secret");
  if (!providedSecret) return false;

  const provided = Buffer.from(providedSecret);
  const expected = Buffer.from(configuredSecret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

/** Đọc các sự kiện đang chờ kể từ vị trí đã lưu. */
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

/** Cập nhật tiến độ chỉ khi chưa bị tiến trình khác đổi. */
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

/** Trả kết quả khi có worker khác chạy song song. */
function cursorConflictResponse(checked: number) {
  return ok({
    status: "cursor_conflict",
    processed: 0,
    checked,
    retryable: true,
  });
}

/** Vercel cho phép function chạy tối đa khoảng này; worker tự dừng sớm hơn để còn thời gian trả kết quả. */
export const maxDuration = 60;

/** Ngắn hơn giới hạn 30 giây của các dịch vụ cron miễn phí; lượt chạy mỗi phút vẫn đủ để xả hàng đợi. */
const WORKER_TIME_BUDGET_MS = 25_000;
/** Số lượt xử lý tối đa mỗi lần chạy. */
const MAX_PASSES_PER_RUN = 12;
/** Thời gian chờ giữa hai lượt. */
const RECEIPT_WAIT_MS = 3_000;

/** Tạm dừng một khoảng thời gian. */
function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Đọc dữ liệu trả về của một lượt. */
async function readPassData(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const payload: unknown = await response.clone().json();
    if (isRecord(payload) && isRecord(payload.data)) return payload.data;
  } catch {
    // Lỗi đọc body được xử lý như phản hồi không có dữ liệu.
  }
  return null;
}

/**
 * Mỗi lượt chỉ gửi một event và một event chỉ được gửi khi event trước đó của cùng đơn đã confirmed,
 * nên một lượt cron đơn lẻ chỉ tiến được một bước. Hàm này lặp nhiều lượt trong giới hạn thời gian:
 * gửi event, chờ receipt vài giây, đối soát rồi gửi event kế tiếp. Các kiểm tra an toàn trong từng
 * lượt (đối soát trước khi gửi, timeline, integrity) không bị đổi.
 */
async function drainPendingQueue(): Promise<Response> {
  const startedAt = Date.now();
  let submittedTotal = 0;
  let passes = 0;
  let idlePasses = 0;
  let receiptWaits = 0;
  let lastResponse: Response | null = null;
  let lastData: Record<string, unknown> | null = null;

  // Event submitting không có hash chặn toàn bộ hàng đợi. Nếu contract chưa ghi event đó thì đưa về pending.
  let recovery: RecoveryOutcome[] = [];
  try {
    recovery = await autoRecoverHashlessSubmittingEvents();
  } catch (recoveryError) {
    console.error("Automatic recovery of hashless submitting events failed", { recoveryError });
  }

  while (passes < MAX_PASSES_PER_RUN && Date.now() - startedAt < WORKER_TIME_BUDGET_MS) {
    passes += 1;
    const response = await runWorkerPass();
    const data = await readPassData(response);
    lastResponse = response;
    lastData = data;

    const step = decideDrainStep({
      responseOk: response.ok,
      data,
      idlePasses,
      receiptWaits,
      submittedTotal,
    });
    submittedTotal += step.submitted;
    idlePasses = step.idlePasses;
    receiptWaits = step.receiptWaits;
    if (step.action === "stop") break;
    if (step.action === "wait") await sleep(RECEIPT_WAIT_MS);
  }

  if (!lastResponse || !lastData || !lastResponse.ok) {
    return lastResponse ?? fail("Blockchain Worker không chạy được lượt xử lý nào.", 500);
  }
  if (submittedTotal === 0) {
    return recovery.length > 0 ? ok({ ...lastData, recovery }) : lastResponse;
  }

  const reconciliationProblem = lastData.status === "reconciliation_required" && !isWaitingForReceipt(lastData);
  return ok({
    ...lastData,
    status: reconciliationProblem ? lastData.status : "processed",
    submitted: submittedTotal,
    passes,
    ...(recovery.length > 0 ? { recovery } : {}),
  });
}

/**
 * POST /api/internal/blockchain/process-pending
 *
 * Gửi tuần tự các event Outbox đủ điều kiện trong giới hạn thời gian của một lượt chạy.
 * Endpoint này không đi qua xác thực ADMIN mà dùng secret riêng cho worker.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const configuredSecret = process.env.BLOCKCHAIN_WORKER_SECRET;
  if (!configuredSecret?.trim()) {
    return fail("Blockchain Worker is not configured.", 503);
  }
  if (!hasValidWorkerSecret(request, configuredSecret)) {
    return fail("Unauthorized", 401);
  }

  return drainPendingQueue();
}

/** Một lượt xử lý: đối soát receipt, rồi gửi tối đa một event đủ điều kiện. */
async function runWorkerPass(): Promise<Response> {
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

/** Kiểm tra giá trị là object thường. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
