-- Phí hoàn hàng: đơn bị hoàn (giao thất bại / hoàn thủ công) thu thêm một khoản bằng đúng phí giao, ở người gửi,
-- tiền mặt khi shipper trả hàng về. Hàng hư hỏng do vận chuyển vẫn được miễn.
begin;

alter table public.orders
  add column if not exists return_fee numeric(12,2) not null default 0 check (return_fee >= 0),
  add column if not exists outbound_fee_paid_at timestamptz;

comment on column public.orders.return_fee is 'Phí hoàn hàng (bằng phí giao) thu của người gửi khi đơn chuyển sang đang hoàn; 0 nếu được miễn.';
comment on column public.orders.outbound_fee_paid_at is 'Thời điểm người gửi đã trả phí chiều giao trước khi đơn bị hoàn (để thu lại phí chiều hoàn).';

create or replace function public.charge_sender_on_return()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_returning boolean;
  v_waived boolean;
begin
  if old.status_id is not distinct from new.status_id then
    return new;
  end if;
  select exists (select 1 from public.order_statuses s where s.id = new.status_id and s.code = 'RETURNING') into v_returning;
  if not v_returning then
    return new;
  end if;

  select exists (select 1 from public.damage_reports d where d.order_id = new.id and d.return_approved_at is not null) into v_waived;
  if v_waived then
    new.return_fee := 0;
    return new;
  end if;

  new.return_fee := new.total_fee;

  if new.shipping_payment_status = 'paid' then
    -- Người gửi đã trả phí chiều giao: mở lại một khoản phí chiều hoàn, thu tiền mặt khi trả hàng về.
    new.outbound_fee_paid_at := coalesce(new.shipping_paid_at, now());
    new.shipping_payment_status := 'pending';
    new.shipping_paid_at := null;
    new.shipping_paid_by := null;
  elsif not (new.shipping_fee_payer = 'receiver'
             and new.shipping_payment_status = 'pending'
             and new.shipping_transferred_at is null) then
    -- Người gửi trả nhưng chưa thu: phí đó chính là phí hoàn, giữ nguyên.
    return new;
  end if;

  new.shipping_fee_payer := 'sender';
  new.shipping_payment_method := 'cash';
  new.shipping_transferred_at := null;
  new.shipping_payee_kind := null;
  new.shipping_payee_bank_bin := null;
  new.shipping_payee_bank_name := null;
  new.shipping_payee_account_number := null;
  new.shipping_payee_account_name := null;
  new.shipping_payee_qr_url := null;

  perform public.notify_order_customers(new.id, 'Phí hoàn hàng',
    'Đơn ' || new.tracking_code || ' được hoàn về nên người gửi trả phí hoàn hàng ' || new.total_fee::bigint::text
    || 'đ (bằng phí giao) bằng tiền mặt khi nhận lại hàng. Đơn hoàn không thu COD.', 'system');
  return new;
end;
$$;

commit;
