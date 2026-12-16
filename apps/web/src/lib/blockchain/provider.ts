// Kết nối Polygon Amoy: tạo provider, ví operator và đối tượng hợp đồng DeliveryTracking.

import {
  Contract,
  getAddress,
  JsonRpcProvider,
  Wallet,
  type BaseContract,
  type ContractTransactionResponse,
} from "ethers";
import DeliveryTrackingAbi from "./DeliveryTracking.abi.json";

/** Mã mạng của testnet Polygon Amoy. */
const POLYGON_AMOY_CHAIN_ID = 80002;

/** Một sự kiện đọc về từ hợp đồng, khớp với struct DeliveryEvent trong Solidity. */
export interface OnChainDeliveryEventStruct {
  eventId: string;
  trackingCode: string;
  eventType: string;
  performedBy: string;
  eventDataHash: string;
  timestamp: bigint;
}

/** Interface typed toi thieu cho cac ham cua DeliveryTracking.sol ma backend goi toi. */
export interface DeliveryTrackingContract extends BaseContract {
  recordEvent(
    trackingCode: string,
    eventType: string,
    performedBy: string,
    eventDataHash: string,
    eventId: string,
  ): Promise<ContractTransactionResponse>;
  getEvents(trackingCode: string): Promise<OnChainDeliveryEventStruct[]>;
  getEventCount(trackingCode: string): Promise<bigint>;
  getLatestEvent(trackingCode: string): Promise<OnChainDeliveryEventStruct>;
  isEventRecorded(eventId: string): Promise<boolean>;
  setOperator(operator: string, allowed: boolean): Promise<ContractTransactionResponse>;
}

/**
 * Trả về mã mạng và địa chỉ ví operator, dùng làm khóa cho khóa gửi giao dịch.
 * Báo lỗi nếu chưa cấu hình private key.
 */
export function getBlockchainOperatorIdentity(): {
  chainId: number;
  operatorAddress: string;
} {
  const privateKey = process.env.BLOCKCHAIN_PRIVATE_KEY;
  if (!privateKey) {
    throw new Error("Missing BLOCKCHAIN_PRIVATE_KEY env var");
  }

  return {
    chainId: POLYGON_AMOY_CHAIN_ID,
    operatorAddress: new Wallet(privateKey).address,
  };
}

/**
 * Vi/service dung de ky va gui giao dich ghi su kien len smart contract
 * DeliveryTracking (xem packages/contracts). CHI dung trong server-side code.
 */
export function getBlockchainOperatorContract(): DeliveryTrackingContract {
  const rpcUrl = process.env.POLYGON_AMOY_RPC_URL;
  const privateKey = process.env.BLOCKCHAIN_PRIVATE_KEY;
  const contractAddress = process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS;

  if (!rpcUrl || !privateKey || !contractAddress) {
    throw new Error(
      "Missing POLYGON_AMOY_RPC_URL, BLOCKCHAIN_PRIVATE_KEY or NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS env vars",
    );
  }

  const provider = new JsonRpcProvider(rpcUrl);
  const wallet = new Wallet(privateKey, provider);
  return new Contract(contractAddress, DeliveryTrackingAbi, wallet) as unknown as DeliveryTrackingContract;
}

/** Contract read-only (khong can private key), du dung de tra cuu/xac minh. */
export function getBlockchainReadOnlyContract(): DeliveryTrackingContract {
  const contractAddress = process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS;

  if (!contractAddress) {
    throw new Error(
      "Missing NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS env var",
    );
  }

  return new Contract(
    contractAddress,
    DeliveryTrackingAbi,
    getBlockchainReadOnlyProvider(),
  ) as unknown as DeliveryTrackingContract;
}

/** Polygon Amoy provider for read-only receipt and contract queries. */
export function getBlockchainReadOnlyProvider(): JsonRpcProvider {
  const rpcUrl = process.env.POLYGON_AMOY_RPC_URL;
  if (!rpcUrl) {
    throw new Error("Missing POLYGON_AMOY_RPC_URL env var");
  }
  return new JsonRpcProvider(rpcUrl);
}

/** Read-only checks required immediately before any Blockchain write path. */
export async function preflightBlockchainWrite(): Promise<{ contractAddress: string }> {
  const configuredAddress = process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS;
  if (!configuredAddress) {
    throw new Error("Missing NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS env var");
  }

  const contractAddress = getAddress(configuredAddress);
  const provider = getBlockchainReadOnlyProvider();
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(POLYGON_AMOY_CHAIN_ID)) {
    throw new Error("Blockchain RPC is not connected to Polygon Amoy");
  }

  const deployedCode = await provider.getCode(contractAddress);
  if (!deployedCode || deployedCode === "0x") {
    throw new Error("DeliveryTracking contract has no deployed bytecode");
  }

  return { contractAddress };
}
