-- Hệ thống không còn neo các mốc nhập kho (IN_WAREHOUSE) và xuất kho trung chuyển (IN_TRANSIT) lên blockchain
-- (xem apps/web/src/lib/blockchain/anchored-events.ts). Dọn các Outbox kho đang chờ để chúng không còn
-- hiện ở trang Blockchain.
--
-- Chỉ xóa bản ghi CHƯA từng gửi lên chain: tx_status = 'pending', chưa có transaction_hash và không bị khóa dispatch.
-- Không đụng tới 'submitting', 'confirmed', 'failed'. Dữ liệu nhập/xuất kho trong warehouse_events giữ nguyên.
-- Muốn neo lại sau này: đặt BLOCKCHAIN_ANCHOR_WAREHOUSE_EVENTS=true rồi dùng công cụ bổ sung Outbox kho ở trang Blockchain.

delete from public.blockchain_events as event_row
 where event_row.event_type in ('IN_WAREHOUSE', 'IN_TRANSIT')
   and event_row.tx_status = 'pending'
   and event_row.transaction_hash is null
   and not exists (
     select 1
       from public.blockchain_dispatch_locks as lock_row
      where lock_row.event_id = event_row.id
   );
