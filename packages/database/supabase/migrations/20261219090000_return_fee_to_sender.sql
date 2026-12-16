begin;

-- Đơn hoàn: người nhận không nhận hàng nên phí "người nhận trả" chưa thu được chuyển sang người gửi,
-- thu tiền mặt khi trả hàng. Đơn đã thu phí (hoặc người trả đã báo chuyển khoản) thì giữ nguyên.
-- Đặt ở database để mọi đường dẫn vào trạng thái hoàn (tự động hết lượt giao, điều phối cho hoàn sớm) đều áp dụng.
create or replace function public.charge_sender_on_return()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.shipping_fee_payer = 'receiver'
     and new.shipping_payment_status = 'pending'
     and new.shipping_transferred_at is null
     and exists (select 1 from public.order_statuses s where s.id = new.status_id and s.code = 'RETURNING') then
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
create trigger trg_charge_sender_on_return
  before update of status_id on public.orders
  for each row execute function public.charge_sender_on_return();

commit;
