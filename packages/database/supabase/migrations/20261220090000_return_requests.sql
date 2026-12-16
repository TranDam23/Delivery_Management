begin;

-- Người nhận yêu cầu trả hàng sau khi đã nhận: người gửi xác nhận, điều phối viên/Admin duyệt,
-- duyệt xong hệ thống tạo một đơn hoàn (chiều ngược) liên kết với đơn gốc. Đơn gốc giữ nguyên "Đã giao".
create table public.return_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null default 'PENDING_SENDER'
    check (status in ('PENDING_SENDER', 'SENDER_REJECTED', 'PENDING_REVIEW', 'REJECTED', 'APPROVED', 'CANCELLED')),
  reason_code text not null check (reason_code in ('DAMAGED', 'WRONG_ITEM', 'MISSING', 'NOT_AS_DESCRIBED', 'CHANGED_MIND')),
  description text not null check (char_length(btrim(description)) >= 20),
  image_urls text[] not null check (cardinality(image_urls) between 1 and 5),
  requested_by uuid not null references public.users(id),
  requested_at timestamptz not null default now(),
  sender_note text,
  sender_responded_by uuid references public.users(id),
  sender_responded_at timestamptz,
  review_note text,
  reviewed_by uuid references public.users(id),
  reviewed_at timestamptz,
  return_order_id uuid references public.orders(id),
  -- Tiền hàng (COD): chưa chuyển cho người gửi thì công ty giữ để hoàn người nhận; đã chuyển thì người gửi tự hoàn.
  cod_action text not null default 'NONE' check (cod_action in ('NONE', 'REFUND_RECEIVER', 'SENDER_REFUNDS')),
  cod_refunded_at timestamptz,
  cod_refunded_by uuid references public.users(id),
  cod_refund_note text
);

-- Mỗi đơn chỉ một yêu cầu; yêu cầu bị từ chối là kết luận cuối, chỉ gửi lại được khi đơn hoàn đã bị hủy.
create unique index uq_return_requests_order on public.return_requests (order_id) where status <> 'CANCELLED';
create index idx_return_requests_status on public.return_requests (status, requested_at desc);
create index idx_return_requests_return_order on public.return_requests (return_order_id) where return_order_id is not null;

alter table public.return_requests enable row level security;
revoke all on table public.return_requests from public, anon, authenticated;
grant select, insert, update on table public.return_requests to service_role;

insert into public.system_settings (key, value, description)
select 'RETURN_WINDOW_DAYS', '3', 'Số ngày người nhận được yêu cầu trả hàng kể từ khi giao thành công'
where not exists (select 1 from public.system_settings where key = 'RETURN_WINDOW_DAYS');

commit;
