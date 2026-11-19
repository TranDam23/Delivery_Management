import type { NextRequest } from "next/server";
import { Contract, Wallet, isAddress } from "ethers";
import { RoleCode } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import {
  getBlockchainReadOnlyContract,
  getBlockchainReadOnlyProvider,
} from "@/lib/blockchain/provider";

const POLYGON_AMOY_CHAIN_ID = 80002n;
const OPERATOR_PROBE_ABI = [
  "function isOperator(address) view returns (bool)",
  "function owner() view returns (address)",
];

interface PreflightChecks {
  rpc: {
    ok: boolean;
    chainId: string | null;
  };
  contractAddress: {
    ok: boolean;
  };
  deployedBytecode: {
    ok: boolean;
  };
  abi: {
    ok: boolean;
    probe: string;
  };
  operator: {
    ok: boolean;
    isOperator: boolean | null;
    isOwner: boolean | null;
  };
  blockchainWriteEnabled: boolean;
  blockchainManualDispatchOnly: boolean;
}

function emptyChecks(): PreflightChecks {
  return {
    rpc: { ok: false, chainId: null },
    contractAddress: { ok: false },
    deployedBytecode: { ok: false },
    abi: { ok: false, probe: "getEventCount(string)" },
    operator: { ok: false, isOperator: null, isOwner: null },
    blockchainWriteEnabled: process.env.BLOCKCHAIN_WRITE_ENABLED === "true",
    blockchainManualDispatchOnly: process.env.BLOCKCHAIN_MANUAL_DISPATCH_ONLY === "true",
  };
}

/**
 * GET /api/admin/blockchain/preflight
 *
 * Performs read-only Polygon Amoy and DeliveryTracking checks. It never
 * submits a transaction and never exposes configured secrets.
 */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const checks = emptyChecks();
  const contractAddress = process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS;
  if (!contractAddress || !isAddress(contractAddress)) {
    return ok({ status: "not_ready", checks });
  }
  checks.contractAddress.ok = true;

  let provider: ReturnType<typeof getBlockchainReadOnlyProvider>;
  try {
    provider = getBlockchainReadOnlyProvider();
    const network = await provider.getNetwork();
    checks.rpc.chainId = network.chainId.toString();
    checks.rpc.ok = network.chainId === POLYGON_AMOY_CHAIN_ID;
  } catch {
    return ok({ status: "not_ready", checks });
  }
  if (!checks.rpc.ok) return ok({ status: "not_ready", checks });

  try {
    const bytecode = await provider.getCode(contractAddress);
    checks.deployedBytecode.ok = bytecode !== "0x";
  } catch {
    return ok({ status: "not_ready", checks });
  }
  if (!checks.deployedBytecode.ok) return ok({ status: "not_ready", checks });

  try {
    const contract = getBlockchainReadOnlyContract();
    // This probes one read-only ABI method only; it does not verify the full ABI.
    await contract.getEventCount("__delivertrust_preflight__");
    checks.abi.ok = true;
  } catch {
    return ok({ status: "not_ready", checks });
  }

  const privateKey = process.env.BLOCKCHAIN_PRIVATE_KEY;
  if (!privateKey) return ok({ status: "not_ready", checks });

  try {
    const operatorAddress = new Wallet(privateKey).address;
    const permissionProbe = new Contract(contractAddress, OPERATOR_PROBE_ABI, provider);
    const [isOperatorResult, ownerResult] = await Promise.all([
      permissionProbe.getFunction("isOperator").staticCall(operatorAddress),
      permissionProbe.getFunction("owner").staticCall(),
    ]);
    if (typeof isOperatorResult !== "boolean" || typeof ownerResult !== "string") {
      return ok({ status: "not_ready", checks });
    }
    checks.operator.isOperator = isOperatorResult;
    checks.operator.isOwner = ownerResult.toLowerCase() === operatorAddress.toLowerCase();
    checks.operator.ok = isOperatorResult || checks.operator.isOwner;
  } catch {
    return ok({ status: "not_ready", checks });
  }

  const ready = checks.rpc.ok
    && checks.contractAddress.ok
    && checks.deployedBytecode.ok
    && checks.abi.ok
    && checks.operator.ok;

  return ok({ status: ready ? "ready" : "not_ready", checks });
}
