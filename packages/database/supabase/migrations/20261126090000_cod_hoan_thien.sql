begin;

-- Hoàn thiện quy trình COD:
--  1) Hạn nộp tiền: cảnh báo CASH_OVERDUE khi shipper giữ COD đã thu quá CASH_HANDOVER_DEADLINE_HOURS giờ mà chưa nộp.
--  2) Chuyển trả có chứng từ: hình thức, mã giao dịch, tài khoản nhận, phí dịch vụ COD khấu trừ và số tiền thực chuyển.
--  3) Phiếu nộp tiền ghi số tiền thực nhận để thấy sai lệch thu thiếu/thu dư.

insert into public.system_settings (key, value, description)
select v.key, v.value, v.description
from (values
  ('CASH_HANDOVER_DEADLINE_HOURS', '24', 'Số giờ tối đa shipper được giữ tiền COD đã thu trước khi phải nộp về bưu cục (quá hạn sẽ có cảnh báo)'),
  ('COD_FEE_PERCENT', '0', 'Phí dịch vụ thu hộ COD (% trên tiền COD) khấu trừ khi chuyển trả người gửi; 0 là không thu phí'),
  ('COD_FEE_MIN', '0', 'Phí dịch vụ thu hộ COD tối thiểu mỗi đơn (đồng) khi COD_FEE_PERCENT lớn hơn 0')
) as v(key, value, description)
where not exists (select 1 from public.system_settings s where s.key = v.key);

-- 2) Chứng từ chuyển trả.
alter table public.cod_transactions
  add column if not exists remit_method text,
  add column if not exists remit_reference text,
  add column if not exists remit_account text,
  add column if not exists remit_fee numeric(14, 2) not null default 0,
  add column if not exists remit_amount numeric(14, 2);

alter table public.cod_transactions drop constraint if exists cod_transactions_remit_method_check;
alter table public.cod_transactions
  add constraint cod_transactions_remit_method_check
  check (remit_method is null or remit_method in ('bank_transfer', 'cash', 'other'));

-- 3) Số tiền thực nhận trên phiếu nộp.
alter table public.cash_handovers
  add column if not exists received_amount numeric(14, 2);

drop function if exists public.confirm_cash_handover(uuid, uuid, text);
drop function if exists public.reject_cash_handover(uuid, uuid, text);

create or replace function public.confirm_cash_handover(p_id uuid, p_user uuid, p_note text, p_received numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.cash_handovers
  set status = 'confirmed', confirmed_by = p_user, confirmed_at = now(), note = nullif(trim(p_note), ''),
      received_amount = coalesce(p_received, cod_amount + fee_amount)
  where id = p_id and status = 'pending';
  if not found then
    raise exception 'HANDOVER_NOT_PENDING';
  end if;
  update public.cod_transactions set handed_over_at = now() where handover_id = p_id;
end;
$$;

create or replace function public.reject_cash_handover(p_id uuid, p_user uuid, p_note text, p_received numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.cash_handovers
  set status = 'rejected', confirmed_by = p_user, confirmed_at = now(), note = nullif(trim(p_note), ''),
      received_amount = p_received
  where id = p_id and status = 'pending';
  if not found then
    raise exception 'HANDOVER_NOT_PENDING';
  end if;
  update public.cod_transactions set handover_id = null where handover_id = p_id and handed_over_at is null;
  update public.orders set shipping_handover_id = null where shipping_handover_id = p_id;
end;
$$;

revoke all on function public.confirm_cash_handover(uuid, uuid, text, numeric) from public, anon, authenticated;
revoke all on function public.reject_cash_handover(uuid, uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.confirm_cash_handover(uuid, uuid, text, numeric) to service_role;
grant execute on function public.reject_cash_handover(uuid, uuid, text, numeric) to service_role;

-- 1) Người nhận cảnh báo theo loại: cảnh báo tiền COD quá hạn nộp gửi thêm cho shipper đang giữ tiền
-- và nhân viên kho của kho shipper đó (người sẽ nhận tiền).
create or replace function public.alert_recipient_ids(p_order_id uuid, p_alert_type text)
returns table(user_id uuid)
language sql stable security definer set search_path = public as $$
  select r.user_id from public.alert_recipient_ids(p_order_id) r
  union
  select t.collected_by
  from public.cod_transactions t
  where p_alert_type = 'CASH_OVERDUE' and t.order_id = p_order_id and t.collected_by is not null
  union
  select u.id
  from public.cod_transactions t
  join public.users shipper on shipper.id = t.collected_by
  join public.users u on u.warehouse_id = shipper.warehouse_id and u.status = 'active'
  join public.roles r on r.id = u.role_id and r.code = 'WAREHOUSE_STAFF'
  where p_alert_type = 'CASH_OVERDUE' and t.order_id = p_order_id and shipper.warehouse_id is not null;
$$;
revoke all on function public.alert_recipient_ids(uuid, text) from public, anon, authenticated;
grant execute on function public.alert_recipient_ids(uuid, text) to service_role;

create or replace function public.notify_operational_alert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.order_id is null then return new; end if;
  insert into public.notifications (user_id, order_id, type, title, message)
  select r.user_id, new.order_id, 'delivery_abnormal', new.title, new.message
  from public.alert_recipient_ids(new.order_id, new.alert_type) r;
  update public.alerts set last_notified_at = now() where id = new.id;
  return new;
end;
$$;

create or replace function public.renotify_unresolved_alerts(p_hours integer default 12)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := 0;
  v_alert record;
begin
  for v_alert in
    select a.id, a.order_id, a.alert_type, a.title, a.message
    from public.alerts a
    where a.status in ('open', 'acknowledged')
      and a.order_id is not null
      and coalesce(a.last_notified_at, a.detected_at) <= now() - make_interval(hours => greatest(p_hours, 1))
      -- Cảnh báo tiền COD quá hạn nộp gắn với đơn đã giao (đơn đã kết thúc) nên không xét trạng thái đơn;
      -- nó tự đóng khi bưu cục xác nhận đã nhận tiền.
      and (
        a.alert_type = 'CASH_OVERDUE'
        or exists (
          select 1 from public.orders o
          join public.order_statuses s on s.id = o.status_id
          where o.id = a.order_id and s.is_final = false
        )
      )
    order by a.detected_at
    limit 500
    for update of a skip locked
  loop
    insert into public.notifications (user_id, order_id, type, title, message)
    select r.user_id, v_alert.order_id, 'delivery_abnormal', 'Nhắc lại: ' || v_alert.title,
           v_alert.message || ' Cảnh báo này vẫn chưa được xử lý.'
    from public.alert_recipient_ids(v_alert.order_id, v_alert.alert_type) r;
    update public.alerts set last_notified_at = now() where id = v_alert.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

commit;
