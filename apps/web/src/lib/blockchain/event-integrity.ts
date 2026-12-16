// Kiểm tra payload trong database còn khớp mã băm đã lưu trước khi cho gửi lên chain.

import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { hashEventPayload } from "./event-payload";

/** Mẫu chuỗi mã băm 32 byte. */
const BYTES32_PATTERN = /^0x[0-9a-f]{64}$/i;

/** Lỗi khi dữ liệu sự kiện không khớp mã băm, kèm lý do và hai giá trị băm. */
export class BlockchainEventIntegrityError extends Error {
  constructor(
    readonly eventId: string,
    readonly reason: string,
    readonly storedHash: string | null,
    readonly computedHash: string | null,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "BlockchainEventIntegrityError";
  }
}

/** Lỗi khi phát hiện sai lệch nhưng không lưu được cảnh báo. */
export class BlockchainEventIntegrityIssuePersistenceError extends Error {
  constructor(eventId: string, options?: ErrorOptions) {
    super(`Could not persist the integrity issue for Blockchain event ${eventId}`, options);
    this.name = "BlockchainEventIntegrityIssuePersistenceError";
  }
}

/** Kiểm tra giá trị là object thường. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Băm lại payload và so với hash đã lưu (và hash truyền vào); sai thì ném lỗi. */
function assertPayloadHash(
  eventId: string,
  payload: unknown,
  storedHash: string | null,
  dispatchHash?: string,
): string {
  if (!isRecord(payload)) {
    throw new BlockchainEventIntegrityError(
      eventId,
      "payload_unverifiable",
      storedHash,
      null,
      "Blockchain event payload không thể xác minh; từ chối dispatch.",
    );
  }
  if (!storedHash || !BYTES32_PATTERN.test(storedHash)) {
    throw new BlockchainEventIntegrityError(
      eventId,
      "stored_hash_invalid",
      storedHash,
      null,
      "Blockchain event_data_hash thiếu hoặc không hợp lệ; từ chối dispatch.",
    );
  }

  let computedHash: string;
  try {
    computedHash = hashEventPayload(payload).hash;
  } catch (hashError) {
    throw new BlockchainEventIntegrityError(
      eventId,
      "payload_hash_uncomputable",
      storedHash,
      null,
      "Không thể tính hash canonical cho Blockchain event; từ chối dispatch.",
      { cause: hashError },
    );
  }

  if (computedHash.toLowerCase() !== storedHash.toLowerCase()) {
    throw new BlockchainEventIntegrityError(
      eventId,
      "payload_hash_mismatch",
      storedHash,
      computedHash,
      "event_data_hash không khớp event_payload canonical; từ chối dispatch.",
    );
  }
  if (
    dispatchHash !== undefined
    && (!BYTES32_PATTERN.test(dispatchHash)
      || dispatchHash.toLowerCase() !== storedHash.toLowerCase())
  ) {
    throw new BlockchainEventIntegrityError(
      eventId,
      "dispatch_hash_mismatch",
      storedHash,
      computedHash,
      "Hash truyền vào Dispatcher không khớp Outbox; từ chối dispatch.",
    );
  }

  return computedHash;
}

/** Kiểm tra toàn vẹn; sai thì ghi vào bảng cảnh báo, đúng thì xóa cảnh báo cũ. */
export async function verifyAndRecordBlockchainEventIntegrity(
  eventId: string,
  payload: unknown,
  storedHash: string | null,
  dispatchHash?: string,
): Promise<void> {
  try {
    assertPayloadHash(eventId, payload, storedHash, dispatchHash);
  } catch (error) {
    if (!(error instanceof BlockchainEventIntegrityError)) throw error;

    const supabase = getSupabaseServiceClient();
    const { error: issueError } = await supabase
      .from("blockchain_event_integrity_issues")
      .upsert({
        event_id: eventId,
        stored_event_data_hash: error.storedHash,
        computed_event_data_hash: error.computedHash,
        reason: error.reason,
        last_detected_at: new Date().toISOString(),
      }, { onConflict: "event_id" });
    if (issueError) {
      console.error("Persisting Blockchain event integrity issue failed", {
        eventId,
        issueError,
      });
      throw new BlockchainEventIntegrityIssuePersistenceError(eventId, { cause: issueError });
    }

    throw error;
  }

  const supabase = getSupabaseServiceClient();
  const { error: clearError } = await supabase
    .from("blockchain_event_integrity_issues")
    .delete()
    .eq("event_id", eventId);
  if (clearError) {
    console.error("Clearing resolved Blockchain event integrity issue failed", {
      eventId,
      clearError,
    });
    throw clearError;
  }
}

/** Đọc sự kiện từ database rồi kiểm tra với hash sắp gửi. */
export async function verifyStoredBlockchainEventIntegrity(
  eventId: string,
  dispatchHash: string,
): Promise<void> {
  const supabase = getSupabaseServiceClient();
  const { data: event, error } = await supabase
    .from("blockchain_events")
    .select("event_data_hash, event_payload")
    .eq("id", eventId)
    .maybeSingle();

  if (error) throw error;
  if (!event) throw new Error(`Blockchain Outbox event ${eventId} was not found`);

  await verifyAndRecordBlockchainEventIntegrity(
    eventId,
    event.event_payload,
    event.event_data_hash,
    dispatchHash,
  );
}
