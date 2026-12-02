begin;

-- Kiểm soát toàn vẹn dữ liệu nghiệp vụ, 4 lớp:
--  1) Chặn: sửa trực tiếp trong database (bảng điều khiển, SQL) các cột đã được neo hoặc liên quan tiền/trạng thái bị từ chối,
--     trừ khi đi qua quy trình điều chỉnh có lý do và được duyệt. Mọi thao tác qua ứng dụng (PostgREST) vẫn chạy bình thường.
--  2) Ghi vết: nhật ký thay đổi chỉ thêm, mỗi dòng nối băm SHA-256 với dòng trước để phát hiện việc sửa/xóa nhật ký.
--  3) Điều chỉnh có kiểm soát: yêu cầu có nhóm lý do + mô tả, người duyệt, ghi giá trị cũ/mới; không sửa đè lịch sử.
--  4) Sự cố bền vững: phát hiện bất thường được lưu thành sự cố, sửa lại dữ liệu chỉ chuyển sang "đã hoàn tác", không xóa.

-- Phiên đến từ ứng dụng (PostgREST kết nối bằng authenticator rồi đổi vai trò); SQL editor/CLI chạy bằng postgres hoặc vai trò khác.
create or replace function public.is_app_session()
returns boolean
language sql stable set search_path = '' as $$
  select session_user in ('authenticator', 'service_role', 'anon', 'authenticated', 'supabase_auth_admin', 'supabase_storage_admin');
$$;

-- ---------------------------------------------------------------------------
-- Lớp 2: nhật ký thay đổi có xích băm.
-- ---------------------------------------------------------------------------
create table public.data_change_log (
  seq bigint primary key,
  table_name text not null,
  row_id uuid not null,
  order_id uuid,
  operation text not null check (operation in ('UPDATE', 'DELETE')),
  changed_columns text[] not null default '{}',
  old_data jsonb,
  new_data jsonb,
  source text not null check (source in ('APP', 'CORRECTION')),
  db_user text not null,
  correction_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  prev_hash text not null,
  row_hash text not null
);
create index idx_data_change_log_row on public.data_change_log (table_name, row_id, seq desc);
create index idx_data_change_log_order on public.data_change_log (order_id, seq desc);

alter table public.data_change_log enable row level security;
revoke all on table public.data_change_log from public, anon, authenticated, service_role;
grant select on table public.data_change_log to service_role;

create or replace function public.data_change_log_hash(
  p_seq bigint, p_prev text, p_table text, p_row uuid, p_op text, p_old jsonb, p_new jsonb, p_source text, p_at timestamptz
) returns text
language sql immutable set search_path = '' as $$
  select encode(
    pg_catalog.sha256(convert_to(concat_ws('|', p_seq, p_prev, p_table, p_row, p_op, coalesce(p_old::text, ''), coalesce(p_new::text, ''), p_source,
      to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')), 'utf8')), 'hex');
$$;

create or replace function public.data_change_log_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'DATA_CHANGE_LOG_IMMUTABLE: nhật ký thay đổi chỉ được thêm, không được sửa hoặc xóa';
end;
$$;
create trigger trg_data_change_log_immutable
  before update or delete on public.data_change_log
  for each row execute function public.data_change_log_immutable();
create trigger trg_data_change_log_no_truncate
  before truncate on public.data_change_log
  for each statement execute function public.data_change_log_immutable();

create or replace function public.record_data_change(
  p_table text, p_row uuid, p_order uuid, p_op text, p_cols text[], p_old jsonb, p_new jsonb, p_source text, p_correction uuid
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_prev text;
  v_seq bigint;
  v_at timestamptz := clock_timestamp();
begin
  perform pg_advisory_xact_lock(hashtext('data_change_log'));
  select seq, row_hash into v_seq, v_prev from public.data_change_log order by seq desc limit 1;
  v_seq := coalesce(v_seq, 0) + 1;
  v_prev := coalesce(v_prev, 'GENESIS');
  insert into public.data_change_log (seq, table_name, row_id, order_id, operation, changed_columns, old_data, new_data, source, db_user, correction_id, created_at, prev_hash, row_hash)
  values (v_seq, p_table, p_row, p_order, p_op, p_cols, p_old, p_new, p_source, session_user, p_correction, v_at, v_prev,
          public.data_change_log_hash(v_seq, v_prev, p_table, p_row, p_op, p_old, p_new, p_source, v_at));
end;
$$;

-- Kiểm tra xích băm: trả về dòng đầu tiên bị đứt (nếu có).
create or replace function public.verify_data_change_log()
returns table(ok boolean, checked bigint, broken_seq bigint)
language plpgsql security definer set search_path = public as $$
declare
  v_row record;
  v_prev text := 'GENESIS';
  v_expected_seq bigint := 1;
  v_count bigint := 0;
begin
  for v_row in select * from public.data_change_log order by seq loop
    v_count := v_count + 1;
    if v_row.seq <> v_expected_seq
       or v_row.prev_hash <> v_prev
       or v_row.row_hash <> public.data_change_log_hash(v_row.seq, v_row.prev_hash, v_row.table_name, v_row.row_id, v_row.operation, v_row.old_data, v_row.new_data, v_row.source, v_row.created_at) then
      return query select false, v_count, v_row.seq;
      return;
    end if;
    v_prev := v_row.row_hash;
    v_expected_seq := v_expected_seq + 1;
  end loop;
  return query select true, v_count, null::bigint;
end;
$$;
revoke all on function public.verify_data_change_log() from public, anon, authenticated;
grant execute on function public.verify_data_change_log() to service_role;

-- ---------------------------------------------------------------------------
-- Lớp 3: yêu cầu điều chỉnh dữ liệu có lý do.
-- ---------------------------------------------------------------------------
create table public.data_corrections (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id),
  target_table text not null check (target_table in ('orders', 'delivery_events', 'warehouse_events', 'cod_transactions')),
  target_id uuid not null,
  field_changes jsonb not null,
  old_values jsonb not null,
  new_values jsonb,
  reason_category text not null check (reason_category in ('DATA_ENTRY_ERROR', 'SYSTEM_ERROR', 'CUSTOMER_REQUEST', 'DISPUTE_RESOLUTION', 'OTHER')),
  reason_note text not null check (char_length(btrim(reason_note)) >= 20),
  status text not null default 'pending' check (status in ('pending', 'applying', 'applied', 'rejected')),
  requested_by uuid not null references public.users(id),
  requested_at timestamptz not null default now(),
  requires_second_approval boolean not null default false,
  reviewed_by uuid references public.users(id),
  reviewed_at timestamptz,
  review_note text,
  single_admin_override boolean not null default false,
  applied_at timestamptz,
  chain_event_id uuid
);
create index idx_data_corrections_order on public.data_corrections (order_id, requested_at desc);
create index idx_data_corrections_status on public.data_corrections (status, requested_at desc);

alter table public.data_corrections enable row level security;
revoke all on table public.data_corrections from public, anon, authenticated, service_role;
grant select, update on table public.data_corrections to service_role;

-- Bảng yêu cầu điều chỉnh cũng không được sửa/xóa trực tiếp ngoài các hàm duyệt.
create or replace function public.guard_data_corrections()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.is_app_session() then
    raise exception 'DATA_PROTECTED: yêu cầu điều chỉnh chỉ được xử lý qua chức năng duyệt điều chỉnh';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'DATA_PROTECTED: không được xóa yêu cầu điều chỉnh';
  end if;
  return new;
end;
$$;
create trigger trg_guard_data_corrections
  before update or delete on public.data_corrections
  for each row execute function public.guard_data_corrections();

-- Lớp 1: chặn sửa trực tiếp các cột được bảo vệ.
create or replace function public.guard_protected_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_cols text[] := string_to_array(tg_argv[0], ',');
  v_changed text[] := '{}';
  v_col text;
  v_old jsonb := to_jsonb(old);
  v_new jsonb;
  v_corr uuid;
  v_allowed text[];
  v_source text;
  v_old_subset jsonb;
  v_new_subset jsonb;
  v_order uuid;
begin
  if tg_op = 'DELETE' then
    v_changed := v_cols;
  else
    v_new := to_jsonb(new);
    foreach v_col in array v_cols loop
      if (v_old -> v_col) is distinct from (v_new -> v_col) then
        v_changed := v_changed || v_col;
      end if;
    end loop;
    if cardinality(v_changed) = 0 then
      return new;
    end if;
  end if;

  begin
    v_corr := nullif(current_setting('app.data_correction_id', true), '')::uuid;
  exception when others then
    v_corr := null;
  end;
  if v_corr is not null and tg_op = 'UPDATE' then
    select array_agg(case when key = 'status_code' then 'status_id' else key end) into v_allowed
    from (
      select jsonb_object_keys(field_changes) as key
      from public.data_corrections
      where id = v_corr and status = 'applying' and target_table = tg_table_name and target_id = (v_old ->> 'id')::uuid
    ) keys;
    if v_allowed is not null and v_changed <@ v_allowed then
      v_source := 'CORRECTION';
    else
      v_corr := null;
    end if;
  else
    v_corr := null;
  end if;

  if v_source is null then
    if public.is_app_session() then
      v_source := 'APP';
    else
      raise exception 'DATA_PROTECTED: không được sửa trực tiếp % (cột: %). Hãy dùng chức năng điều chỉnh dữ liệu có lý do.', tg_table_name, array_to_string(v_changed, ', ')
        using errcode = 'P0001';
    end if;
  end if;

  select jsonb_object_agg(c, v_old -> c) into v_old_subset from unnest(v_changed) c;
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(c, v_new -> c) into v_new_subset from unnest(v_changed) c;
  end if;
  v_order := case when tg_table_name = 'orders' then (v_old ->> 'id')::uuid else nullif(v_old ->> 'order_id', '')::uuid end;
  perform public.record_data_change(tg_table_name, (v_old ->> 'id')::uuid, v_order, tg_op, v_changed, v_old_subset, v_new_subset, v_source, v_corr);
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger trg_guard_orders before update or delete on public.orders
  for each row execute function public.guard_protected_change('status_id,cod_amount,total_fee,pickup_warehouse_id,delivery_warehouse_id,tracking_code');
create trigger trg_guard_cod_transactions before update or delete on public.cod_transactions
  for each row execute function public.guard_protected_change('amount,status,collected_by,collected_at,handed_over_at,reconciled_at');
create trigger trg_guard_delivery_events before update or delete on public.delivery_events
  for each row execute function public.guard_protected_change('order_id,delivery_id,status_id,performed_by,event_time,note,image_url,from_status_id');
create trigger trg_guard_warehouse_events before update or delete on public.warehouse_events
  for each row execute function public.guard_protected_change('order_id,shipment_leg_id,warehouse_id,event_type,performed_by,event_time,note,package_condition,actual_weight_kg');
create trigger trg_guard_blockchain_events before update or delete on public.blockchain_events
  for each row execute function public.guard_protected_change('order_id,event_type,event_data_hash,event_payload,delivery_event_id,performed_by');

-- Tạo yêu cầu điều chỉnh. Chỉ nhận các bảng và cột nằm trong danh sách cho phép.
create or replace function public.request_data_correction(
  p_actor uuid,
  p_order uuid,
  p_table text,
  p_target uuid,
  p_changes jsonb,
  p_category text,
  p_reason text,
  p_requires_second boolean
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_allowed text[];
  v_key text;
  v_row jsonb;
  v_old jsonb := '{}'::jsonb;
  v_owner uuid;
  v_id uuid;
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'CORRECTION_EMPTY';
  end if;
  v_allowed := case p_table
    when 'orders' then array['status_code', 'cod_amount', 'total_fee']
    when 'delivery_events' then array['note', 'event_time']
    when 'warehouse_events' then array['note', 'event_time', 'package_condition', 'actual_weight_kg']
    when 'cod_transactions' then array['amount']
    else null end;
  if v_allowed is null then
    raise exception 'CORRECTION_TABLE_NOT_ALLOWED';
  end if;
  for v_key in select jsonb_object_keys(p_changes) loop
    if not (v_key = any(v_allowed)) then
      raise exception 'CORRECTION_COLUMN_NOT_ALLOWED:%', v_key;
    end if;
  end loop;

  execute format('select to_jsonb(t) from public.%I t where id = $1', p_table) into v_row using p_target;
  if v_row is null then
    raise exception 'CORRECTION_TARGET_NOT_FOUND';
  end if;
  v_owner := case when p_table = 'orders' then p_target else nullif(v_row ->> 'order_id', '')::uuid end;
  if v_owner is distinct from p_order then
    raise exception 'CORRECTION_TARGET_ORDER_MISMATCH';
  end if;

  for v_key in select jsonb_object_keys(p_changes) loop
    if v_key = 'status_code' then
      if not exists (select 1 from public.order_statuses where code = p_changes ->> 'status_code') then
        raise exception 'CORRECTION_STATUS_NOT_FOUND';
      end if;
      v_old := v_old || jsonb_build_object('status_code', (select code from public.order_statuses where id = (v_row ->> 'status_id')::uuid));
    else
      v_old := v_old || jsonb_build_object(v_key, v_row -> v_key);
    end if;
  end loop;

  insert into public.data_corrections (order_id, target_table, target_id, field_changes, old_values, reason_category, reason_note, requested_by, requires_second_approval)
  values (p_order, p_table, p_target, p_changes, v_old, p_category, btrim(p_reason), p_actor, p_requires_second)
  returning id into v_id;
  return v_id;
end;
$$;

-- Duyệt và áp dụng điều chỉnh trong cùng một giao dịch.
create or replace function public.approve_data_correction(
  p_id uuid,
  p_reviewer uuid,
  p_note text,
  p_override boolean default false
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_c public.data_corrections%rowtype;
  v_changes jsonb;
begin
  select * into v_c from public.data_corrections where id = p_id for update;
  if not found then
    raise exception 'CORRECTION_NOT_FOUND';
  end if;
  if v_c.status <> 'pending' then
    raise exception 'CORRECTION_NOT_PENDING';
  end if;
  if v_c.requires_second_approval and v_c.requested_by = p_reviewer and not p_override then
    raise exception 'SECOND_APPROVER_REQUIRED';
  end if;

  update public.data_corrections
     set status = 'applying', reviewed_by = p_reviewer, reviewed_at = now(), review_note = nullif(btrim(p_note), ''),
         single_admin_override = (v_c.requires_second_approval and v_c.requested_by = p_reviewer)
   where id = p_id;
  perform set_config('app.data_correction_id', p_id::text, true);
  v_changes := v_c.field_changes;

  if v_c.target_table = 'orders' then
    update public.orders set
      status_id = case when v_changes ? 'status_code' then (select id from public.order_statuses where code = v_changes ->> 'status_code') else status_id end,
      cod_amount = case when v_changes ? 'cod_amount' then (v_changes ->> 'cod_amount')::numeric else cod_amount end,
      total_fee = case when v_changes ? 'total_fee' then (v_changes ->> 'total_fee')::numeric else total_fee end
    where id = v_c.target_id;
  elsif v_c.target_table = 'delivery_events' then
    update public.delivery_events set
      note = case when v_changes ? 'note' then v_changes ->> 'note' else note end,
      event_time = case when v_changes ? 'event_time' then (v_changes ->> 'event_time')::timestamptz else event_time end
    where id = v_c.target_id;
  elsif v_c.target_table = 'warehouse_events' then
    update public.warehouse_events set
      note = case when v_changes ? 'note' then v_changes ->> 'note' else note end,
      event_time = case when v_changes ? 'event_time' then (v_changes ->> 'event_time')::timestamptz else event_time end,
      package_condition = case when v_changes ? 'package_condition' then v_changes ->> 'package_condition' else package_condition end,
      actual_weight_kg = case when v_changes ? 'actual_weight_kg' then (v_changes ->> 'actual_weight_kg')::numeric else actual_weight_kg end
    where id = v_c.target_id;
  elsif v_c.target_table = 'cod_transactions' then
    update public.cod_transactions set amount = (v_changes ->> 'amount')::numeric where id = v_c.target_id;
  end if;
  if not found then
    raise exception 'CORRECTION_TARGET_NOT_FOUND';
  end if;

  update public.data_corrections set status = 'applied', applied_at = now(), new_values = v_changes where id = p_id;
  perform set_config('app.data_correction_id', '', true);
  return jsonb_build_object('order_id', v_c.order_id, 'target_table', v_c.target_table, 'target_id', v_c.target_id,
                            'old_values', v_c.old_values, 'new_values', v_changes, 'category', v_c.reason_category, 'reason', v_c.reason_note,
                            'requested_by', v_c.requested_by);
end;
$$;

create or replace function public.reject_data_correction(p_id uuid, p_reviewer uuid, p_note text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if nullif(btrim(p_note), '') is null then
    raise exception 'CORRECTION_REJECT_NOTE_REQUIRED';
  end if;
  update public.data_corrections
     set status = 'rejected', reviewed_by = p_reviewer, reviewed_at = now(), review_note = btrim(p_note)
   where id = p_id and status = 'pending';
  if not found then
    raise exception 'CORRECTION_NOT_PENDING';
  end if;
end;
$$;

revoke all on function public.request_data_correction(uuid, uuid, text, uuid, jsonb, text, text, boolean) from public, anon, authenticated;
revoke all on function public.approve_data_correction(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.reject_data_correction(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.request_data_correction(uuid, uuid, text, uuid, jsonb, text, text, boolean) to service_role;
grant execute on function public.approve_data_correction(uuid, uuid, text, boolean) to service_role;
grant execute on function public.reject_data_correction(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Lớp 4: sự cố toàn vẹn lưu bền vững.
-- ---------------------------------------------------------------------------
create table public.data_integrity_incidents (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,
  order_id uuid not null references public.orders(id),
  tracking_code text not null,
  finding_code text not null,
  event_id uuid,
  event_type text,
  severity text not null,
  message text not null,
  diffs jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open', 'reverted', 'acknowledged')),
  recurrence integer not null default 1,
  first_detected_at timestamptz not null default now(),
  last_detected_at timestamptz not null default now(),
  reverted_at timestamptz,
  acknowledged_by uuid references public.users(id),
  acknowledged_at timestamptz,
  acknowledge_note text
);
create index idx_data_integrity_incidents_status on public.data_integrity_incidents (status, last_detected_at desc);
create index idx_data_integrity_incidents_order on public.data_integrity_incidents (order_id);

alter table public.data_integrity_incidents enable row level security;
revoke all on table public.data_integrity_incidents from public, anon, authenticated, service_role;
grant select, insert, update on table public.data_integrity_incidents to service_role;

-- Sự cố không bị xóa: chỉ cho cập nhật trạng thái qua ứng dụng.
create or replace function public.guard_data_integrity_incidents()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'DATA_PROTECTED: không được xóa sự cố toàn vẹn dữ liệu';
  end if;
  if not public.is_app_session() then
    raise exception 'DATA_PROTECTED: sự cố toàn vẹn dữ liệu chỉ được cập nhật qua ứng dụng';
  end if;
  return new;
end;
$$;
create trigger trg_guard_data_integrity_incidents
  before update or delete on public.data_integrity_incidents
  for each row execute function public.guard_data_integrity_incidents();

-- Cảnh báo DATA_TAMPER gửi cho mọi Admin; cảnh báo này và cảnh báo COD quá hạn luôn được nhắc lại cho tới khi xử lý.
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
  where p_alert_type = 'DATA_TAMPER' and u.status = 'active';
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
      and (
        a.alert_type in ('CASH_OVERDUE', 'DATA_TAMPER')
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
