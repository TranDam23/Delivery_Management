begin;

-- Cảnh báo điều phối viên phải giải quyết một đơn (từ trang Gợi ý AI).
-- Mỗi lần Admin bấm cảnh báo được đếm một lần; đủ DISPATCH_WARNING_LIMIT lần (mặc định 3) mà đơn chưa được giải quyết
-- thì đơn chuyển thành "cảnh báo đỏ", chỉ Admin đóng được. Đơn kết thúc (giao xong, hoàn, hủy) thì tự đóng.

insert into public.system_settings (key, value, description)
select 'DISPATCH_WARNING_LIMIT', '3', 'Số lần cảnh báo điều phối viên chưa được giải quyết trước khi đơn thành cảnh báo đỏ cho Admin'
where not exists (select 1 from public.system_settings where key = 'DISPATCH_WARNING_LIMIT');

create table public.dispatch_escalations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  -- warned: đã cảnh báo; reported: điều phối viên báo đã xử lý (Admin có thể cảnh báo tiếp); red: cảnh báo đỏ; resolved: đã đóng
  status text not null default 'warned' check (status in ('warned', 'reported', 'red', 'resolved')),
  warn_count integer not null default 0,
  first_warned_at timestamptz not null default now(),
  last_warned_at timestamptz not null default now(),
  red_at timestamptz,
  reported_by uuid references public.users(id),
  reported_at timestamptz,
  report_note text,
  resolved_by uuid references public.users(id),
  resolved_at timestamptz,
  resolve_note text,
  auto_resolved boolean not null default false
);
-- Mỗi đơn chỉ có một hồ sơ đang mở; đếm số lần cảnh báo dồn vào hồ sơ đó.
create unique index uq_dispatch_escalations_open on public.dispatch_escalations (order_id) where status <> 'resolved';
create index idx_dispatch_escalations_status on public.dispatch_escalations (status, last_warned_at desc);

create table public.dispatch_warnings (
  id uuid primary key default gen_random_uuid(),
  escalation_id uuid not null references public.dispatch_escalations(id) on delete cascade,
  seq integer not null,
  warned_by uuid not null references public.users(id),
  warned_at timestamptz not null default now(),
  note text
);
create index idx_dispatch_warnings_escalation on public.dispatch_warnings (escalation_id, seq);

alter table public.dispatch_escalations enable row level security;
alter table public.dispatch_warnings enable row level security;
revoke all on table public.dispatch_escalations, public.dispatch_warnings from public, anon, authenticated;
grant select, insert, update on table public.dispatch_escalations to service_role;
grant select, insert on table public.dispatch_warnings to service_role;

-- Ghi một lần cảnh báo: tăng bộ đếm, chuyển đỏ khi đủ ngưỡng và gửi thông báo, nguyên tử trong một giao dịch.
create or replace function public.warn_dispatcher(p_order uuid, p_actor uuid, p_note text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tracking text;
  v_final boolean;
  v_limit integer;
  v_row public.dispatch_escalations%rowtype;
  v_count integer;
  v_status text;
  v_title text;
  v_message text;
  v_dispatchers integer;
begin
  select o.tracking_code, s.is_final into v_tracking, v_final
  from public.orders o join public.order_statuses s on s.id = o.status_id
  where o.id = p_order;
  if not found then
    raise exception 'ESCALATION_ORDER_NOT_FOUND';
  end if;
  if v_final then
    raise exception 'ESCALATION_ORDER_FINISHED';
  end if;

  select coalesce((select value::integer from public.system_settings where key = 'DISPATCH_WARNING_LIMIT' and value ~ '^[0-9]+$'), 3) into v_limit;
  v_limit := greatest(v_limit, 1);

  -- Khóa theo đơn để hai lần bấm cùng lúc không đếm thiếu hoặc tạo hai hồ sơ.
  perform pg_advisory_xact_lock(hashtext('dispatch_escalation:' || p_order::text));
  select * into v_row from public.dispatch_escalations where order_id = p_order and status <> 'resolved' for update;
  if not found then
    insert into public.dispatch_escalations (order_id) values (p_order) returning * into v_row;
  end if;

  v_count := v_row.warn_count + 1;
  v_status := case when v_row.status = 'red' or v_count >= v_limit then 'red' else 'warned' end;
  update public.dispatch_escalations
     set warn_count = v_count,
         status = v_status,
         last_warned_at = now(),
         red_at = case when v_status = 'red' then coalesce(red_at, now()) else red_at end
   where id = v_row.id;
  insert into public.dispatch_warnings (escalation_id, seq, warned_by, note)
  values (v_row.id, v_count, p_actor, nullif(btrim(p_note), ''));

  if v_status = 'red' then
    v_title := format('CẢNH BÁO ĐỎ: đơn %s chưa được giải quyết', v_tracking);
    v_message := format('Đơn %s đã bị cảnh báo %s lần mà chưa được giải quyết. Admin cần xử lý trực tiếp.', v_tracking, v_count);
  else
    v_title := format('Cảnh báo lần %s: đơn %s cần xử lý', v_count, v_tracking);
    v_message := format('Đơn %s cần được điều phối viên giải quyết (lần cảnh báo %s/%s).', v_tracking, v_count, v_limit);
  end if;
  if nullif(btrim(p_note), '') is not null then
    v_message := v_message || ' Ghi chú: ' || btrim(p_note);
  end if;

  insert into public.notifications (user_id, order_id, type, title, message)
  select r.user_id, p_order, 'delivery_abnormal', v_title, v_message from public.alert_recipient_ids(p_order) r;
  get diagnostics v_dispatchers = row_count;

  -- Cảnh báo đỏ, hoặc không có điều phối viên nào nhận, thì báo cho mọi Admin.
  if v_status = 'red' or v_dispatchers = 0 then
    insert into public.notifications (user_id, order_id, type, title, message)
    select u.id, p_order, 'delivery_abnormal', v_title,
           v_message || case when v_dispatchers = 0 then ' Hiện không có điều phối viên nào phụ trách đơn này.' else '' end
    from public.users u join public.roles r on r.id = u.role_id and r.code = 'ADMIN'
    where u.status = 'active';
  end if;

  return jsonb_build_object('id', v_row.id, 'warn_count', v_count, 'limit', v_limit, 'status', v_status, 'dispatchers', v_dispatchers);
end;
$$;

-- Điều phối viên báo đã xử lý. Cảnh báo đỏ vẫn giữ nguyên (chỉ Admin đóng), số lần cảnh báo không bị xóa.
create or replace function public.report_dispatch_escalation(p_id uuid, p_actor uuid, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_order uuid;
  v_tracking text;
begin
  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'ESCALATION_NOTE_REQUIRED';
  end if;
  update public.dispatch_escalations
     set status = case when status = 'red' then 'red' else 'reported' end,
         reported_by = p_actor, reported_at = now(), report_note = btrim(p_note)
   where id = p_id and status <> 'resolved'
   returning order_id into v_order;
  if v_order is null then
    raise exception 'ESCALATION_NOT_OPEN';
  end if;
  select tracking_code into v_tracking from public.orders where id = v_order;
  insert into public.notifications (user_id, order_id, type, title, message)
  select u.id, v_order, 'delivery_abnormal', format('Điều phối viên báo đã xử lý đơn %s', v_tracking), btrim(p_note)
  from public.users u join public.roles r on r.id = u.role_id and r.code = 'ADMIN'
  where u.status = 'active';
end;
$$;

-- Admin đóng hồ sơ cảnh báo (bắt buộc ghi cách giải quyết).
create or replace function public.resolve_dispatch_escalation(p_id uuid, p_actor uuid, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if char_length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'ESCALATION_NOTE_REQUIRED';
  end if;
  update public.dispatch_escalations
     set status = 'resolved', resolved_by = p_actor, resolved_at = now(), resolve_note = btrim(p_note)
   where id = p_id and status <> 'resolved';
  if not found then
    raise exception 'ESCALATION_NOT_OPEN';
  end if;
end;
$$;

-- Đơn đã kết thúc thì không còn gì để điều phối: tự đóng hồ sơ (vẫn giữ lịch sử).
create or replace function public.close_finished_dispatch_escalations()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  update public.dispatch_escalations e
     set status = 'resolved', auto_resolved = true, resolved_at = now(),
         resolve_note = 'Tự đóng vì đơn hàng đã kết thúc.'
    from public.orders o join public.order_statuses s on s.id = o.status_id
   where e.order_id = o.id and e.status <> 'resolved' and s.is_final;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.warn_dispatcher(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.report_dispatch_escalation(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.resolve_dispatch_escalation(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.close_finished_dispatch_escalations() from public, anon, authenticated;
grant execute on function public.warn_dispatcher(uuid, uuid, text) to service_role;
grant execute on function public.report_dispatch_escalation(uuid, uuid, text) to service_role;
grant execute on function public.resolve_dispatch_escalation(uuid, uuid, text) to service_role;
grant execute on function public.close_finished_dispatch_escalations() to service_role;

commit;
