begin;

-- 1) Chống gửi trùng email quá hạn: lượt quét phải "giữ chỗ" hồ sơ trước khi gửi.
alter table public.order_overdue_cases add column if not exists notice_claimed_at timestamptz;

-- 2) Cảnh báo kho thiếu shipper (NO_SHIPPER) gửi cho điều phối viên phụ trách và mọi Admin, vì chỉ Admin gán được nhân viên vào kho.
create or replace function public.alert_recipient_ids(p_order_id uuid, p_alert_type text)
returns table(user_id uuid)
language sql stable security definer set search_path = public as $$
  select r.user_id from public.alert_recipient_ids(p_order_id) r where p_alert_type <> 'DATA_TAMPER'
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
  where p_alert_type = 'CASH_OVERDUE' and t.order_id = p_order_id and shipper.warehouse_id is not null
  union
  select u.id
  from public.users u
  join public.roles r on r.id = u.role_id and r.code = 'ADMIN'
  where p_alert_type in ('DATA_TAMPER', 'NO_SHIPPER') and u.status = 'active';
$$;

commit;
