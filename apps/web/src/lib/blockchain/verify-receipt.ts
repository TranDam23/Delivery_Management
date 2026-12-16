// Kiểm chứng receipt: đúng giao dịch, đúng hợp đồng và đúng dữ liệu trong log.

import { getAddress, Interface, type TransactionReceipt } from "ethers";
import DeliveryTrackingAbi from "./DeliveryTracking.abi.json";
import { onChainEventIdFromDatabaseUuid } from "./record-event";

/** Các kết quả kiểm chứng có thể có. */
export type DeliveryEventReceiptVerificationStatus =
  | "verified"
  | "reverted"
  | "invalid_receipt"
  | "wrong_contract"
  | "invalid_log";

/** Dữ liệu mong đợi phải có trong receipt. */
export interface ExpectedDeliveryEventReceipt {
  dbEventId: string;
  transactionHash: string;
  trackingCode: string;
  eventType: string;
  performedByAddress: string;
  eventDataHash: string;
  contractAddress: string;
}

/** Kết quả kiểm chứng. */
export interface DeliveryEventReceiptVerification {
  status: DeliveryEventReceiptVerificationStatus;
}

/** Bộ giải mã log theo ABI của hợp đồng. */
const deliveryTrackingInterface = new Interface(DeliveryTrackingAbi);

/** So sánh hai địa chỉ ví. */
function addressesEqual(left: string, right: string): boolean {
  try {
    return getAddress(left) === getAddress(right);
  } catch {
    return false;
  }
}

/** So sánh hai chuỗi hex, không phân biệt hoa thường. */
function valuesEqual(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/**
 * Verifies that a receipt contains the expected DeliveryEventRecorded event
 * emitted by the configured DeliveryTracking contract.
 */
export function verifyDeliveryEventReceipt(
  receipt: TransactionReceipt | null | undefined,
  expected: ExpectedDeliveryEventReceipt,
): DeliveryEventReceiptVerification {
  if (
    !receipt
    || typeof receipt.status !== "number"
    || typeof receipt.to !== "string"
    || typeof receipt.hash !== "string"
  ) {
    return { status: "invalid_receipt" };
  }

  if (!valuesEqual(receipt.hash, expected.transactionHash)) {
    return { status: "invalid_receipt" };
  }

  if (!addressesEqual(receipt.to, expected.contractAddress)) {
    return { status: "wrong_contract" };
  }

  if (receipt.status === 0) {
    return { status: "reverted" };
  }

  if (receipt.status !== 1) {
    return { status: "invalid_receipt" };
  }

  let expectedEventId: string;
  try {
    expectedEventId = onChainEventIdFromDatabaseUuid(expected.dbEventId);
  } catch {
    return { status: "invalid_log" };
  }

  for (const log of receipt.logs) {
    if (!addressesEqual(log.address, expected.contractAddress)) {
      continue;
    }

    let parsedLog;
    try {
      parsedLog = deliveryTrackingInterface.parseLog({
        topics: log.topics,
        data: log.data,
      });
    } catch {
      continue;
    }

    if (!parsedLog || parsedLog.name !== "DeliveryEventRecorded") {
      continue;
    }

    const eventId = parsedLog.args.eventId;
    const trackingCode = parsedLog.args.trackingCode;
    const eventType = parsedLog.args.eventType;
    const performedBy = parsedLog.args.performedBy;
    const eventDataHash = parsedLog.args.eventDataHash;
    if (
      valuesEqual(String(eventId), expectedEventId)
      && String(trackingCode) === expected.trackingCode
      && String(eventType) === expected.eventType
      && addressesEqual(String(performedBy), expected.performedByAddress)
      && valuesEqual(String(eventDataHash), expected.eventDataHash)
    ) {
      return { status: "verified" };
    }
  }

  return { status: "invalid_log" };
}
