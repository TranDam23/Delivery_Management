// Kiểu dữ liệu sự kiện blockchain.

import type { BlockchainEventType, BlockchainTransactionStatus } from "../enums";

/** Bản ghi sự kiện blockchain. */
export interface BlockchainEvent {
  id: string;
  order_id: string;
  event_type: BlockchainEventType;
  event_data_hash: string;
  previous_hash: string | null;
  transaction_hash: string | null;
  block_number: number | null;
  performed_by: string | null;
  chain_timestamp: string | null;
  tx_status: BlockchainTransactionStatus;
  created_at: string;
}

/** Payload gui len smart contract DeliveryTracking.recordEvent() */
export interface RecordDeliveryEventInput {
  trackingCode: string;
  eventType: BlockchainEventType;
  performedBy: string;
  eventDataHash: string;
}

/** Ket qua tra ve tu chain sau khi verify hanh trinh don hang */
export interface OnChainDeliveryEvent {
  trackingCode: string;
  eventType: string;
  performedBy: string;
  eventDataHash: string;
  timestamp: number;
  txHash: string;
  blockNumber: number;
}
