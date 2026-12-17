begin;

-- Shipper đăng ký thêm lượng đơn trong một ngày; điều phối viên/Admin duyệt hoặc từ chối (từ chối bắt buộc có lý do).
-- Lượng đơn được duyệt chỉ cộng thêm vào giới hạn của đúng ngày làm việc (giờ Việt Nam), không đổi giới hạn gốc của shipper.
create table public.shipper_capacity_requests (
  id uuid primary key default gen_random_uuid(),
  shipper_id uuid not null references public.users(id) on delete cascade,
  work_date date not null,
  extra_orders integer not null check (extra_orders between 1 and 100),
  reason text not null check (char_length(btrim(reason)) >= 10),
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references public.users(id),
  reviewed_at timestamptz,
  review_note text,
  -- Đã duyệt/từ chối thì phải biết ai xử lý và khi nào; từ chối thì bắt buộc có lý do.
  constraint shipper_capacity_requests_reviewed_check
    check (status not in ('APPROVED', 'REJECTED') or (reviewed_by is not null and reviewed_at is not null)),
  constraint shipper_capacity_requests_reject_reason_check
    check (status <> 'REJECTED' or char_length(btrim(coalesce(review_note, ''))) >= 5)
);

-- Mỗi shipper chỉ có một yêu cầu đang chờ cho mỗi ngày.
create unique index uq_shipper_capacity_requests_pending
  on public.shipper_capacity_requests (shipper_id, work_date) where status = 'PENDING';
create index idx_shipper_capacity_requests_status on public.shipper_capacity_requests (status, requested_at desc);
create index idx_shipper_capacity_requests_shipper_day
  on public.shipper_capacity_requests (shipper_id, work_date) where status = 'APPROVED';

alter table public.shipper_capacity_requests enable row level security;
revoke all on table public.shipper_capacity_requests from public, anon, authenticated;
grant select, insert, update on table public.shipper_capacity_requests to service_role;

-- Trigger chặn quá giới hạn cộng thêm số đơn đã được duyệt cho hôm nay (giờ Việt Nam).
create or replace function public.enforce_shipper_assignment_rules()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_type text;
  v_limit integer;
  v_default text;
  v_extra integer;
  v_day_start timestamptz;
  v_count integer;
begin
  if new.assigned_staff_id is null or new.leg_type = 'TRANSFER' then return new; end if;
  -- Giu nguyen nguoi phu trach (vi du giao lai cung shipper) thi khong kiem tra lai.
  if tg_op = 'UPDATE' and old.assigned_staff_id is not distinct from new.assigned_staff_id then return new; end if;
  if new.status = 'CANCELLED' then return new; end if;

  select shipper_type, daily_assignment_limit into v_type, v_limit
  from public.users where id = new.assigned_staff_id;
  if v_type is null then return new; end if;

  if (new.leg_type = 'PICKUP' and v_type = 'DELIVERY') or (new.leg_type = 'LAST_MILE' and v_type = 'PICKUP') then
    raise exception 'SHIPPER_TYPE_MISMATCH: shipper khong thuoc loai phu hop voi chang nay';
  end if;

  if v_limit is null then
    select value into v_default from public.system_settings where key = 'SHIPPER_DAILY_ASSIGNMENT_LIMIT';
    v_limit := coalesce(nullif(v_default, '')::integer, 20);
  end if;

  select coalesce(sum(r.extra_orders), 0) into v_extra
  from public.shipper_capacity_requests r
  where r.shipper_id = new.assigned_staff_id
    and r.status = 'APPROVED'
    and r.work_date = (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  v_limit := v_limit + v_extra;

  v_day_start := (date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh')) at time zone 'Asia/Ho_Chi_Minh';
  select count(*) into v_count
  from public.shipment_legs l
  where l.assigned_staff_id = new.assigned_staff_id
    and l.id is distinct from new.id
    and l.status <> 'CANCELLED'
    and l.assigned_at >= v_day_start;

  if v_count >= v_limit then
    raise exception 'SHIPPER_DAILY_LIMIT_REACHED: shipper da du % don trong ngay', v_limit;
  end if;
  return new;
end;
$$;

commit;
