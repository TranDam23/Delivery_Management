// Gửi giao dịch recordEvent lên hợp đồng và kiểm chứng kết quả.

import {
  dataSlice,
  getAddress,
  isError,
  keccak256,
  toUtf8Bytes,
  zeroPadValue,
  type ContractTransactionResponse,
} from "ethers";
import type { BlockchainEventType } from "@delivery/shared";
import { verifyStoredBlockchainEventIntegrity } from "./event-integrity";
import { getBlockchainOperatorContract } from "./provider";
import { verifyDeliveryEventReceipt } from "./verify-receipt";
export { hashEventPayload } from "./event-payload";

/** Dữ liệu cần để ghi một mốc lên chain. */
export interface RecordDeliveryEventParams {
  /** UUID cua ban ghi blockchain_events.id trong Database. */
  dbEventId: string;
  trackingCode: string;
  eventType: BlockchainEventType;
  performedByAddress: string;
  /** keccak256 của payload đã chuẩn hóa, xem hashEventPayload. */
  eventDataHash: string;
  onSubmitted?: (txHash: string) => Promise<void>;
}

/** Mẫu UUID chuẩn của mã sự kiện trong database. */
const DATABASE_EVENT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Chuyen UUID Database thanh bytes32 deterministic de retry dung cung event ID. */
export function onChainEventIdFromDatabaseUuid(dbEventId: string): string {
  if (!DATABASE_EVENT_ID_PATTERN.test(dbEventId)) {
    throw new TypeError("dbEventId must be a canonical UUID");
  }

  return zeroPadValue(`0x${dbEventId.replace(/-/g, "")}`, 32);
}

/** Kết quả sau khi giao dịch được xác nhận. */
export interface RecordDeliveryEventResult {
  eventDataHash: string;
  transactionHash: string;
  submittedTransactionHash: string;
  blockNumber: number;
  chainTimestamp: string | null;
}

/** Giao dịch đã gửi nhưng chưa chờ receipt. */
interface SubmittedDeliveryEventTransaction {
  transaction: ContractTransactionResponse;
  contractAddress: string;
}

/** Lỗi khi không xác định được giao dịch thành công hay chưa; không được tự gửi lại. */
export class BlockchainTransactionOutcomeUnknownError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "BlockchainTransactionOutcomeUnknownError";
  }
}

/** Lỗi khi đã gửi giao dịch nhưng không lưu được hash vào database. */
export class BlockchainTransactionHashPersistenceError extends Error {
  readonly transactionHash: string;

  constructor(transactionHash: string, options?: ErrorOptions) {
    super("Blockchain transaction was submitted but its hash could not be persisted", options);
    this.name = "BlockchainTransactionHashPersistenceError";
    this.transactionHash = transactionHash;
  }
}

/** Lỗi khi giao dịch bị hợp đồng từ chối (revert). */
export class BlockchainTransactionRevertedError extends Error {
  readonly transactionHash: string;
  readonly submittedTransactionHash: string;
  readonly blockNumber: number | null;

  constructor(
    message: string,
    transactionHash: string,
    options?: ErrorOptions,
    submittedTransactionHash = transactionHash,
    blockNumber: number | null = null,
  ) {
    super(message, options);
    this.name = "BlockchainTransactionRevertedError";
    this.transactionHash = transactionHash;
    this.submittedTransactionHash = submittedTransactionHash;
    this.blockNumber = blockNumber;
  }
}

/** So sánh hai địa chỉ ví, không phân biệt cách viết hoa thường. */
function addressesEqual(value: string, expectedAddress: string): boolean {
  try {
    return getAddress(value) === getAddress(expectedAddress);
  } catch {
    return false;
  }
}

/**
 * Địa chỉ đại diện ẩn danh cho một tài khoản nội bộ. Người dùng không có ví
 * riêng nên không đưa users.id hay thông tin cá nhân lên chain; ai có users.id
 * vẫn tính lại được địa chỉ này để đối chiếu.
 */
export function actorAddressForUser(userId: string): string {
  return getAddress(dataSlice(keccak256(toUtf8Bytes(`delivertrust:user:${userId}`)), 12));
}

/**
 * Kiểm tra toàn vẹn, gọi recordEvent rồi báo hash về để lưu ngay.
 * Chưa chờ giao dịch được đưa vào khối.
 */
async function submitDeliveryEventTransaction(
  params: RecordDeliveryEventParams,
): Promise<SubmittedDeliveryEventTransaction> {
  await verifyStoredBlockchainEventIntegrity(params.dbEventId, params.eventDataHash);

  if (process.env.BLOCKCHAIN_WRITE_ENABLED !== "true") {
    throw new BlockchainTransactionOutcomeUnknownError(
      "Blockchain writes are disabled",
    );
  }

  const contractAddress = process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS;
  if (!contractAddress) {
    throw new BlockchainTransactionOutcomeUnknownError(
      "Missing NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS env var",
    );
  }

  const contract = getBlockchainOperatorContract();
  const onChainEventId = onChainEventIdFromDatabaseUuid(params.dbEventId);
  let transaction: ContractTransactionResponse;
  try {
    transaction = await contract.recordEvent(
      params.trackingCode,
      params.eventType,
      params.performedByAddress,
      params.eventDataHash,
      onChainEventId,
    );
  } catch (error) {
    throw new BlockchainTransactionOutcomeUnknownError(
      "Blockchain transaction submission outcome is unknown",
      { cause: error },
    );
  }

  try {
    await params.onSubmitted?.(transaction.hash);
  } catch (error) {
    throw new BlockchainTransactionHashPersistenceError(transaction.hash, { cause: error });
  }

  return { transaction, contractAddress };
}

/**
 * Broadcasts and atomically persists the transaction hash without waiting for
 * a receipt. Reconciliation owns receipt verification and finalization.
 */
export async function submitDeliveryEventOnChain(
  params: RecordDeliveryEventParams,
): Promise<{ transactionHash: string }> {
  if (!params.onSubmitted) {
    throw new TypeError("Hash persistence callback is required before returning from submission");
  }
  const { transaction } = await submitDeliveryEventTransaction(params);
  return { transactionHash: transaction.hash };
}

/** Ghi một mốc sự kiện lên smart contract DeliveryTracking bằng ví operator. */
export async function recordDeliveryEventOnChain(
  params: RecordDeliveryEventParams,
): Promise<RecordDeliveryEventResult> {
  const { transaction: tx, contractAddress } = await submitDeliveryEventTransaction(params);

  let receipt: Awaited<ReturnType<typeof tx.wait>>;
  try {
    receipt = await tx.wait();
  } catch (error) {
    if (isError(error, "TRANSACTION_REPLACED")) {
      const replacementReceipt = error.receipt;
      if (
        error.reason !== "repriced"
        || error.cancelled
        || !replacementReceipt
        || typeof replacementReceipt.hash !== "string"
        || typeof replacementReceipt.blockNumber !== "number"
        || !Number.isSafeInteger(replacementReceipt.blockNumber)
        || replacementReceipt.blockNumber < 0
        || typeof replacementReceipt.getBlock !== "function"
        || error.replacement.hash.toLowerCase() !== replacementReceipt.hash.toLowerCase()
        || error.replacement.from.toLowerCase() !== tx.from.toLowerCase()
        || typeof tx.to !== "string"
        || typeof error.replacement.to !== "string"
        || !addressesEqual(error.replacement.to, tx.to)
        || error.replacement.data.toLowerCase() !== tx.data.toLowerCase()
        || error.replacement.value !== tx.value
        || error.replacement.nonce !== tx.nonce
      ) {
        throw new BlockchainTransactionOutcomeUnknownError(
          "Blockchain transaction replacement outcome is unknown",
          { cause: error },
        );
      }

      const replacementVerification = verifyDeliveryEventReceipt(replacementReceipt, {
        dbEventId: params.dbEventId,
        transactionHash: replacementReceipt.hash,
        trackingCode: params.trackingCode,
        eventType: params.eventType,
        performedByAddress: params.performedByAddress,
        eventDataHash: params.eventDataHash,
        contractAddress,
      });
      if (replacementVerification.status === "reverted") {
        throw new BlockchainTransactionRevertedError(
          "Blockchain replacement transaction reverted",
          replacementReceipt.hash,
          { cause: error },
          tx.hash,
          replacementReceipt.blockNumber,
        );
      }
      if (replacementVerification.status !== "verified") {
        throw new BlockchainTransactionOutcomeUnknownError(
          "Blockchain replacement receipt could not be verified",
          { cause: error },
        );
      }

      let chainTimestamp: string | null = null;
      let replacementBlock: Awaited<ReturnType<typeof replacementReceipt.getBlock>> | null = null;
      try {
        replacementBlock = await replacementReceipt.getBlock();
      } catch (blockError) {
        console.warn("Verified Blockchain replacement receipt has no readable block timestamp", {
          transactionHash: replacementReceipt.hash,
          blockError,
        });
      }

      if (replacementBlock) {
        const timestamp = replacementBlock.timestamp;
        if (typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp >= 0) {
          try {
            chainTimestamp = new Date(timestamp * 1000).toISOString();
          } catch (dateError) {
            console.warn("Verified Blockchain replacement receipt has an invalid block timestamp", {
              transactionHash: replacementReceipt.hash,
              dateError,
            });
          }
        } else {
          console.warn("Verified Blockchain replacement receipt returned an invalid block timestamp", {
            transactionHash: replacementReceipt.hash,
          });
        }
      }

      return {
        eventDataHash: params.eventDataHash,
        transactionHash: replacementReceipt.hash,
        submittedTransactionHash: tx.hash,
        blockNumber: replacementReceipt.blockNumber,
        chainTimestamp,
      };
    }

    const failedReceipt = typeof error === "object" && error !== null && "receipt" in error
      ? error.receipt
      : null;
    if (
      typeof failedReceipt === "object"
      && failedReceipt !== null
      && "status" in failedReceipt
      && failedReceipt.status === 0
      && "hash" in failedReceipt
      && typeof failedReceipt.hash === "string"
      && failedReceipt.hash.toLowerCase() === tx.hash.toLowerCase()
      && "to" in failedReceipt
      && typeof failedReceipt.to === "string"
      && addressesEqual(failedReceipt.to, contractAddress)
      && "blockNumber" in failedReceipt
      && typeof failedReceipt.blockNumber === "number"
      && Number.isSafeInteger(failedReceipt.blockNumber)
      && failedReceipt.blockNumber >= 0
    ) {
      throw new BlockchainTransactionRevertedError(
        "Blockchain transaction reverted",
        failedReceipt.hash,
        { cause: error },
        tx.hash,
        failedReceipt.blockNumber,
      );
    }
    throw new BlockchainTransactionOutcomeUnknownError(
      "Blockchain transaction was submitted but its final outcome is unknown",
      { cause: error },
    );
  }
  if (!receipt) {
    throw new BlockchainTransactionOutcomeUnknownError(
      "Blockchain transaction was submitted but no receipt was returned",
    );
  }

  const verification = verifyDeliveryEventReceipt(receipt, {
    dbEventId: params.dbEventId,
    transactionHash: tx.hash,
    trackingCode: params.trackingCode,
    eventType: params.eventType,
    performedByAddress: params.performedByAddress,
    eventDataHash: params.eventDataHash,
    contractAddress,
  });
  if (verification.status === "reverted") {
    throw new BlockchainTransactionRevertedError(
      "Blockchain transaction reverted",
      receipt.hash,
      undefined,
      tx.hash,
      receipt.blockNumber,
    );
  }
  if (verification.status !== "verified") {
    throw new BlockchainTransactionOutcomeUnknownError(
      "Blockchain receipt could not be verified",
    );
  }

  const block = await receipt.getBlock().catch(() => null);

  return {
    eventDataHash: params.eventDataHash,
    transactionHash: receipt.hash,
    submittedTransactionHash: tx.hash,
    blockNumber: receipt.blockNumber,
    chainTimestamp: block ? new Date(block.timestamp * 1000).toISOString() : null,
  };
}
