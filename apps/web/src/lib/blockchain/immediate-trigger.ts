// Kích hoạt gửi một sự kiện lên blockchain ngay sau khi API đã trả kết quả.

import { z } from "zod";
import { after } from "next/server";
import { dispatchPendingBlockchainEvent } from "@/lib/blockchain/dispatch-pending";
import {
  isBlockchainWriteEnabled,
  isManualDispatchOnlyEnabled,
} from "@/lib/blockchain/queue-event";

/** Kiểm tra mã sự kiện đúng định dạng UUID. */
const UUID_SCHEMA = z.string().uuid();

/** Kiểm tra giá trị là object thường (không phải null hay mảng). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Schedules a single, identified Outbox event after the business response.
 * The callback submits and persists its hash; receipt reconciliation is separate.
 */
export function triggerImmediateBlockchainDispatch(eventId: string): void {
  if (!UUID_SCHEMA.safeParse(eventId).success) {
    console.error("Immediate Blockchain trigger rejected an invalid event ID");
    return;
  }
  if (!isBlockchainWriteEnabled() || isManualDispatchOnlyEnabled()) return;

  try {
    after(async () => {
      try {
        const response = await dispatchPendingBlockchainEvent(eventId, {
          submissionOnly: true,
        });
        if (!response.ok) {
          await response.body?.cancel();
          console.error("Immediate Blockchain submission did not complete", {
            eventId,
            httpStatus: response.status,
          });
          return;
        }

        const payload: unknown = await response.json();
        if (!isRecord(payload) || payload.success !== true || !isRecord(payload.data)) {
          console.error("Immediate Blockchain submission returned an invalid response", {
            eventId,
            httpStatus: response.status,
          });
          return;
        }
        const data = payload.data;

        if (
          data
          && (
            (typeof data.failed === "number" && data.failed > 0)
            || (typeof data.skipped === "number" && data.skipped > 0)
            || (typeof data.unknown === "number" && data.unknown > 0)
          )
        ) {
          console.warn("Immediate Blockchain submission was skipped, failed, or has an unknown outcome", {
            eventId,
            failed: data.failed,
            skipped: data.skipped,
            unknown: data.unknown,
          });
        }
      } catch (triggerError) {
        console.error("Immediate Blockchain trigger failed", { eventId, triggerError });
      }
    });
  } catch (registrationError) {
    console.error("Registering Immediate Blockchain trigger failed", {
      eventId,
      registrationError,
    });
  }
}
