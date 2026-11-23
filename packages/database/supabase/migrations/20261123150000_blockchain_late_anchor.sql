begin;

-- Cho phép admin chấp nhận ghi "muộn" một event Outbox lên blockchain.
-- Quy tắc thứ tự của worker buộc mọi mốc cũ hơn phải lên chain trước mốc mới hơn. Đơn cũ có mốc muộn đã lên chain
-- trước (do bản ghi Outbox của mốc cũ bị thiếu lúc ghi chain đang tắt) thì mốc cũ không bao giờ gửi được.
-- Khi late_anchor = true, worker bỏ qua RIÊNG quy tắc thứ tự đó; mọi kiểm tra toàn vẹn khác vẫn áp dụng.
-- Contract không ràng buộc thứ tự nên ghi muộn là hợp lệ; thời gian thật của sự kiện vẫn nằm trong payload đã băm.
alter table public.blockchain_events
  add column if not exists late_anchor boolean not null default false;

comment on column public.blockchain_events.late_anchor is
  'Admin cho phép ghi muộn: bỏ qua quy tắc thứ tự thời gian khi gửi event này lên blockchain.';

commit;
