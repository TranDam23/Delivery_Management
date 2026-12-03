begin;

-- Đơn quá thời hạn giao mà chưa giao thành công: gửi email cho người gửi và người nhận, sau OVERDUE_LOCK_GRACE_HOURS giờ
-- (mặc định 24) vẫn chưa giao thì khóa đơn. Khóa chặn phân công shipper, xuất kho giao, bắt đầu giao và báo giao thành công;
-- kho vẫn nhập/nhận lại hàng và tuyến hoàn vẫn chạy để hàng không thất lạc. Admin mở khóa kèm hạn giao mới.

insert into public.system_settings (key, value, description)
select v.key, v.value, v.description
from (values
  ('OVERDUE_LOCK_ENABLED', '1', 'Bật (1) hoặc tắt (0) việc tự gửi email và khóa đơn quá hạn giao'),
  ('OVERDUE_LOCK_GRACE_HOURS', '24', 'Số giờ kể từ khi gửi email quá hạn đến khi khóa đơn')
) as v(key, value, description)
where not exists (select 1 from public.system_settings s where s.key = v.key);

create table public.order_overdue_cases (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  due_at timestamptz not null,
  detected_at timestamptz not null default now(),
  -- Email báo quá hạn. Chưa gửi được (ví dụ chưa cấu hình SMTP) thì chưa bắt đầu đếm giờ khóa.
  notice_status text not null default 'pending' check (notice_status in ('pending', 'sent', 'no_email', 'failed')),
  notice_sent_at timestamptz,
  notice_recipients text,
  notice_attempts integer not null default 0,
  lock_due_at timestamptz,
  locked_at timestamptz,
  lock_email_status text check (lock_email_status in ('sent', 'no_email', 'failed')),
  unlocked_at timestamptz,
  unlocked_by uuid references public.users(id),
  unlock_note text,
  new_due_at timestamptz,
  closed_at timestamptz
);
create unique index uq_order_overdue_cases_active on public.order_overdue_cases (order_id) where unlocked_at is null and closed_at is null;
create index idx_order_overdue_cases_pending on public.order_overdue_cases (notice_status, detected_at) where unlocked_at is null and closed_at is null;
create index idx_order_overdue_cases_lock_due on public.order_overdue_cases (lock_due_at) where locked_at is null and unlocked_at is null and closed_at is null;

alter table public.order_overdue_cases enable row level security;
revoke all on table public.order_overdue_cases from public, anon, authenticated;
grant select, insert, update on table public.order_overdue_cases to service_role;

create or replace function public.is_order_locked(p_order uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.order_overdue_cases
    where order_id = p_order and locked_at is not null and unlocked_at is null and closed_at is null
  );
$$;

-- Chốt chặn ở database (lưới an toàn cho mọi API): chặng giao chiều đi của đơn bị khóa không được phân công, bắt đầu giao hay hoàn tất.
create or replace function public.block_locked_shipment_leg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.is_return, false) or not public.is_order_locked(new.order_id) then
    return new;
  end if;
  if new.assigned_staff_id is not null
     and (tg_op = 'INSERT' or new.assigned_staff_id is distinct from old.assigned_staff_id) then
    raise exception 'ORDER_LOCKED_OVERDUE: đơn đang bị khóa do quá hạn giao, không được phân công shipper';
  end if;
  if tg_op = 'UPDATE' and new.leg_type = 'LAST_MILE' and new.status is distinct from old.status
     and new.status in ('IN_PROGRESS', 'COMPLETED') then
    raise exception 'ORDER_LOCKED_OVERDUE: đơn đang bị khóa do quá hạn giao, không được xuất giao hoặc hoàn tất chặng giao cuối';
  end if;
  return new;
end;
$$;
create trigger trg_block_locked_shipment_leg
  before insert or update on public.shipment_legs
  for each row execute function public.block_locked_shipment_leg();

create or replace function public.block_locked_delivery_event()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_code text;
  v_is_return boolean;
begin
  if not public.is_order_locked(new.order_id) then
    return new;
  end if;
  select code into v_code from public.order_statuses where id = new.status_id;
  if v_code not in ('DELIVERING', 'DELIVERED') then
    return new;
  end if;
  select l.is_return into v_is_return
  from public.deliveries d join public.shipment_legs l on l.id = d.shipment_leg_id
  where d.id = new.delivery_id;
  if coalesce(v_is_return, false) then
    return new;
  end if;
  raise exception 'ORDER_LOCKED_OVERDUE: đơn đang bị khóa do quá hạn giao, không được bắt đầu giao hoặc báo giao thành công';
end;
$$;
create trigger trg_block_locked_delivery_event
  before insert on public.delivery_events
  for each row execute function public.block_locked_delivery_event();

-- Admin mở khóa: đặt hạn giao mới cho đơn và đóng hồ sơ quá hạn hiện tại. Quá hạn mới thì quy trình lặp lại.
create or replace function public.unlock_overdue_order(p_order uuid, p_actor uuid, p_new_due timestamptz, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_new_due is null or p_new_due <= now() then
    raise exception 'UNLOCK_DEADLINE_INVALID';
  end if;
  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'UNLOCK_NOTE_REQUIRED';
  end if;
  update public.order_overdue_cases
     set unlocked_at = now(), unlocked_by = p_actor, unlock_note = btrim(p_note), new_due_at = p_new_due
   where order_id = p_order and unlocked_at is null and closed_at is null;
  if not found then
    raise exception 'ORDER_NOT_LOCKED';
  end if;
  update public.orders set expected_delivery_date = p_new_due where id = p_order;
end;
$$;

revoke all on function public.is_order_locked(uuid) from public, anon, authenticated;
revoke all on function public.unlock_overdue_order(uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.is_order_locked(uuid) to service_role;
grant execute on function public.unlock_overdue_order(uuid, uuid, timestamptz, text) to service_role;

commit;
