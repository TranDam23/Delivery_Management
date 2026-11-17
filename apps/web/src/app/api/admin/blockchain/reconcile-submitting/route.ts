import type { NextRequest } from "next/server";
import { isAddress } from "ethers";
import { BlockchainTransactionStatus, RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { actorAddressForUser } from "@/lib/blockchain/record-event";
import { getBlockchainReadOnlyProvider } from "@/lib/blockchain/provider";
import { verifyDeliveryEventReceipt } from "@/lib/blockchain/verify-receipt";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

interface SubmittingBlockchainEvent {
  id: string;
  transaction_hash: string;
  event_type: string | null;
  performed_by: string | null;
  event_data_hash: string | null;
  orders: { tracking_code: string } | { tracking_code: string }[] | null;
}

interface ReconciliationSummary {
  confirmed: number;
  failed: number;
  pending: number;
  errors: number;
  unknown: number;
}

function getTrackingCode(event: SubmittingBlockchainEvent): string | null {
  if (Array.isArray(event.orders)) return event.orders[0]?.tracking_code ?? null;
  return event.orders?.tracking_code ?? null;
}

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

  const contractAddress = process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS;
  if (!contractAddress || !isAddress(contractAddress)) {
    console.error("DeliveryTracking contract address is missing or invalid");
    return fail("Địa chỉ DeliveryTracking contract không hợp lệ.", 503);
  }

  const supabase = getSupabaseServiceClient();
  const { data: rows, error: lookupError } = await supabase
    .from("blockchain_events")
    .select("id, transaction_hash, event_type, performed_by, event_data_hash, orders(tracking_code)")
    .eq("tx_status", BlockchainTransactionStatus.SUBMITTING)
    .not("transaction_hash", "is", null)
    .order("created_at", { ascending: true })
    .limit(10);
  if (lookupError) {
    console.error("Loading submitting Blockchain events failed", { lookupError });
    return fail("Không thể tải Blockchain events đang submitting.", 500);
  }

  const events = (rows ?? []) as SubmittingBlockchainEvent[];
  const summary: ReconciliationSummary = {
    confirmed: 0,
    failed: 0,
    pending: 0,
    errors: 0,
    unknown: 0,
  };

  let provider: ReturnType<typeof getBlockchainReadOnlyProvider>;
  try {
    provider = getBlockchainReadOnlyProvider();
  } catch (providerError) {
    console.error("Creating read-only Polygon Amoy provider failed", { providerError });
    return fail("Không thể kết nối Polygon Amoy RPC.", 503);
  }

  let network;
  try {
    network = await provider.getNetwork();
  } catch (networkError) {
    console.error("Reading Polygon Amoy network failed", { networkError });
    return fail("Không thể xác minh mạng Polygon Amoy.", 503);
  }
  if (network.chainId !== 80002n) {
    console.error("Unexpected Blockchain network", {
      expectedChainId: 80002,
      actualChainId: network.chainId.toString(),
    });
    return fail("RPC không trỏ tới Polygon Amoy.", 503);
  }

  for (const event of events) {
    const trackingCode = getTrackingCode(event);
    if (
      !event.transaction_hash
      || !trackingCode
      || !event.event_type
      || !event.performed_by
      || !event.event_data_hash
    ) {
      console.error("Submitting Blockchain event is missing receipt verification data", {
        eventId: event.id,
      });
      summary.errors += 1;
      continue;
    }

    let performedByAddress: string;
    try {
      performedByAddress = actorAddressForUser(event.performed_by);
    } catch (mappingError) {
      console.error("Mapping Blockchain performed_by to actor address failed", {
        eventId: event.id,
        mappingError,
      });
      summary.errors += 1;
      continue;
    }

    let receipt;
    try {
      receipt = await provider.getTransactionReceipt(event.transaction_hash);
    } catch (rpcError) {
      console.error("Reading Polygon transaction receipt failed", {
        eventId: event.id,
        transactionHash: event.transaction_hash,
        rpcError,
      });
      summary.errors += 1;
      continue;
    }

    if (!receipt) {
      summary.pending += 1;
      continue;
    }

    const verification = verifyDeliveryEventReceipt(receipt, {
      dbEventId: event.id,
      transactionHash: event.transaction_hash,
      trackingCode,
      eventType: event.event_type,
      performedByAddress,
      eventDataHash: event.event_data_hash,
      contractAddress,
    });

    if (
      verification.status === "invalid_receipt"
      || verification.status === "wrong_contract"
      || verification.status === "invalid_log"
    ) {
      console.error("Polygon transaction receipt could not prove the expected DeliveryTracking event", {
        eventId: event.id,
        transactionHash: event.transaction_hash,
        verification: verification.status,
      });
      summary.unknown += 1;
      continue;
    }

    const nextStatus = verification.status === "verified"
      ? BlockchainTransactionStatus.CONFIRMED
      : verification.status === "reverted"
        ? BlockchainTransactionStatus.FAILED
        : null;
    if (!nextStatus) {
      summary.unknown += 1;
      continue;
    }

    let chainTimestamp: string | undefined;
    if (verification.status === "verified") {
      try {
        const block = await provider.getBlock(receipt.blockNumber);
        if (
          !block
          || typeof block.timestamp !== "number"
          || !Number.isFinite(block.timestamp)
          || block.timestamp < 0
        ) {
          throw new Error("Block timestamp is unavailable or invalid");
        }
        chainTimestamp = new Date(block.timestamp * 1000).toISOString();
      } catch (blockError) {
        console.error("Reading confirmed transaction block timestamp failed", {
          eventId: event.id,
          transactionHash: event.transaction_hash,
          blockError,
        });
        summary.errors += 1;
        continue;
      }
    }

    const updatePayload: {
      tx_status: BlockchainTransactionStatus;
      block_number: number;
      chain_timestamp?: string;
    } = {
      tx_status: nextStatus,
      block_number: receipt.blockNumber,
    };
    if (chainTimestamp) updatePayload.chain_timestamp = chainTimestamp;

    const { data: updatedRow, error: updateError } = await supabase
      .from("blockchain_events")
      .update(updatePayload)
      .eq("id", event.id)
      .eq("tx_status", BlockchainTransactionStatus.SUBMITTING)
      .eq("transaction_hash", event.transaction_hash)
      .select("id")
      .maybeSingle();

    if (updateError || !updatedRow) {
      console.error("Conditional Blockchain reconciliation update failed", {
        eventId: event.id,
        transactionHash: event.transaction_hash,
        nextStatus,
        reason: updateError ?? "No submitting row matched the original transaction hash",
      });
      summary.errors += 1;
      continue;
    }

    if (nextStatus === BlockchainTransactionStatus.CONFIRMED) {
      summary.confirmed += 1;
    } else {
      summary.failed += 1;
    }
  }

  return ok({ status: "processed", ...summary });
}
