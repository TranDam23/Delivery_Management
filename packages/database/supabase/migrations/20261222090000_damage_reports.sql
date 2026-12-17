begin;

-- Báo cáo hàng hư hỏng: ghi nhận ai phát hiện, ở khâu nào và ai chịu trách nhiệm (người phụ trách ngay trước khâu phát hiện).
-- Điều phối viên/Admin quyết định hoàn hàng về người gửi và kết luận trách nhiệm sau.
--   WAREHOUSE_INBOUND    kho phát hiện khi nhập kho          → shipper/tài xế của chặng vừa đến kho chịu trách nhiệm
--   PRE_PICKUP_HANDOVER  shipper phát hiện khi nhận hàng ở kho phát (chưa nhận) → nhân viên kho gần nhất chịu trách nhiệm
--   IN_DELIVERY          shipper báo hư hỏng khi đã nhận hàng, đang giao        → chính shipper đó chịu trách nhiệm
--   RECEIVER_REPORT      người nhận báo sau khi nhận hàng                       → shipper giao hàng chịu trách nhiệm
create table public.damage_reports (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  shipment_leg_id uuid references public.shipment_legs(id) on delete set null,
  return_request_id uuid references public.return_requests(id) on delete set null,
  stage text not null check (stage in ('WAREHOUSE_INBOUND', 'PRE_PICKUP_HANDOVER', 'IN_DELIVERY', 'RECEIVER_REPORT')),
  reported_by uuid not null references public.users(id),
  reported_at timestamptz not null default now(),
  description text not null check (char_length(btrim(description)) >= 3),
  image_urls text[] not null default '{}' check (cardinality(image_urls) <= 5),
  -- Người chịu trách nhiệm; null khi không xác định được (vẫn báo điều phối viên để xử lý).
  responsible_user_id uuid references public.users(id),
  responsible_role text check (responsible_role is null or responsible_role in ('DELIVERY_STAFF', 'WAREHOUSE_STAFF')),
  responsible_note text,
  -- Điều phối viên/Admin quyết định hoàn hàng về người gửi.
  return_approved_by uuid references public.users(id),
  return_approved_at timestamptz,
  -- Kết luận trách nhiệm (giải quyết sau): xác nhận lỗi hoặc miễn trách, bắt buộc có ghi chú.
  fault_status text not null default 'PENDING' check (fault_status in ('PENDING', 'CONFIRMED', 'CLEARED')),
  fault_note text,
  fault_decided_by uuid references public.users(id),
  fault_decided_at timestamptz,
  constraint damage_reports_fault_decided_check
    check (fault_status = 'PENDING' or (fault_decided_by is not null and fault_decided_at is not null and char_length(btrim(coalesce(fault_note, ''))) >= 5))
);

-- Mỗi chặng chỉ có một báo cáo cho mỗi khâu; mỗi yêu cầu trả hàng chỉ sinh một báo cáo.
create unique index uq_damage_reports_leg_stage on public.damage_reports (shipment_leg_id, stage) where shipment_leg_id is not null;
create unique index uq_damage_reports_return_request on public.damage_reports (return_request_id) where return_request_id is not null;
create index idx_damage_reports_order on public.damage_reports (order_id);
create index idx_damage_reports_fault on public.damage_reports (fault_status, reported_at desc);
create index idx_damage_reports_responsible on public.damage_reports (responsible_user_id) where responsible_user_id is not null;

alter table public.damage_reports enable row level security;
revoke all on table public.damage_reports from public, anon, authenticated;
grant select, insert, update on table public.damage_reports to service_role;

-- Hoàn hàng vì hư hỏng do khâu vận chuyển: người gửi không bị chuyển phí "người nhận trả" sang mình.
create or replace function public.charge_sender_on_return()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.shipping_fee_payer = 'receiver'
     and new.shipping_payment_status = 'pending'
     and new.shipping_transferred_at is null
     and exists (select 1 from public.order_statuses s where s.id = new.status_id and s.code = 'RETURNING')
     and not exists (select 1 from public.damage_reports d where d.order_id = new.id and d.return_approved_at is not null) then
    new.shipping_fee_payer := 'sender';
    new.shipping_payment_method := 'cash';
    new.shipping_payee_kind := null;
    new.shipping_payee_bank_bin := null;
    new.shipping_payee_bank_name := null;
    new.shipping_payee_account_number := null;
    new.shipping_payee_account_name := null;
    new.shipping_payee_qr_url := null;

    perform public.notify_order_customers(new.id, 'Phí vận chuyển chuyển sang người gửi',
      'Đơn ' || new.tracking_code || ' được hoàn về nên người gửi trả phí vận chuyển khi nhận lại hàng.', 'system');
  end if;
  return new;
end;
$$;

commit;
