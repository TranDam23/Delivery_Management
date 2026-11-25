begin;

-- Nhắc lại cảnh báo vận hành chưa được giải quyết.
-- Cảnh báo (đơn trễ hạn, bị giữ quá lâu, luồng bất thường) chỉ gửi thông báo một lần khi phát sinh. Nếu điều phối viên
-- chưa xử lý (cảnh báo còn "open" hoặc mới "acknowledged"), cứ mỗi ALERT_RENOTIFY_HOURS giờ (mặc định 12) hệ thống
-- gửi thông báo nhắc lại cho điều phối viên phụ trách cho tới khi cảnh báo được xử lý, bỏ qua hoặc đơn kết thúc.

alter table public.alerts add column if not exists last_notified_at timestamptz;
update public.alerts set last_notified_at = detected_at where last_notified_at is null;

insert into public.system_settings (key, value, description)
select 'ALERT_RENOTIFY_HOURS', '12', 'Số giờ giữa các lần nhắc lại cảnh báo vận hành chưa được giải quyết'
where not exists (select 1 from public.system_settings where key = 'ALERT_RENOTIFY_HOURS');

-- Điều phối viên phụ trách một đơn: gán đúng kho lấy/giao của đơn, hoặc kho cấp tỉnh trùng tỉnh với kho đó.
-- (Điều phối viên hiện chỉ gán vào kho cấp tỉnh nên cách chỉ so khớp kho trước đây không bao giờ tìm ra người nhận.)
create or replace function public.alert_recipient_ids(p_order_id uuid)
returns table(user_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct u.id
  from public.orders o
  join public.warehouses w on w.id in (o.pickup_warehouse_id, o.delivery_warehouse_id)
  join public.users u on u.status = 'active' and u.warehouse_id is not null
  join public.roles r on r.id = u.role_id and r.code = 'DISPATCHER'
  join public.warehouses uw on uw.id = u.warehouse_id
  where o.id = p_order_id
    and (u.warehouse_id = w.id
         or (uw.warehouse_level = 'PROVINCE' and uw.province = w.province));
$$;
revoke all on function public.alert_recipient_ids(uuid) from public, anon, authenticated;
grant execute on function public.alert_recipient_ids(uuid) to service_role;

create or replace function public.notify_operational_alert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.order_id is null then return new; end if;
  insert into public.notifications (user_id, order_id, type, title, message)
  select r.user_id, new.order_id, 'delivery_abnormal', new.title, new.message
  from public.alert_recipient_ids(new.order_id) r;
  update public.alerts set last_notified_at = now() where id = new.id;
  return new;
end;
$$;

-- Gửi nhắc lại cho các cảnh báo chưa giải quyết đã quá p_hours giờ kể từ lần thông báo gần nhất.
create or replace function public.renotify_unresolved_alerts(p_hours integer default 12)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := 0;
  v_alert record;
begin
  for v_alert in
    select a.id, a.order_id, a.title, a.message
    from public.alerts a
    where a.status in ('open', 'acknowledged')
      and a.order_id is not null
      and coalesce(a.last_notified_at, a.detected_at) <= now() - make_interval(hours => greatest(p_hours, 1))
      and exists (
        select 1 from public.orders o
        join public.order_statuses s on s.id = o.status_id
        where o.id = a.order_id and s.is_final = false
      )
    order by a.detected_at
    limit 500
    for update of a skip locked
  loop
    insert into public.notifications (user_id, order_id, type, title, message)
    select r.user_id, v_alert.order_id, 'delivery_abnormal', 'Nhắc lại: ' || v_alert.title,
           v_alert.message || ' Cảnh báo này vẫn chưa được xử lý.'
    from public.alert_recipient_ids(v_alert.order_id) r;
    update public.alerts set last_notified_at = now() where id = v_alert.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.renotify_unresolved_alerts(integer) from public, anon, authenticated;
grant execute on function public.renotify_unresolved_alerts(integer) to service_role;

commit;
