begin;

-- Khôi phục event Outbox bị kẹt ở `submitting` mà không có transaction hash.
--
-- Tình huống: tiến trình bị dừng (timeout serverless) sau khi vào ranh giới phát giao dịch nhưng trước
-- khi lưu hash. Khóa gửi chuyển sang `manual_review` và giữ event đó, nên mọi event khác bị chặn.
-- Hàm này chỉ được gọi sau khi ứng dụng đã hỏi contract `isEventRecorded(eventId)`:
--   - requeue     : contract chưa ghi event này, đưa event về `pending` và nhả khóa. Gửi lại là an toàn vì
--                   contract từ chối eventId trùng (EventAlreadyRecorded).
--   - attach_hash : contract đã ghi event, gắn hash giao dịch (đã được ứng dụng đối chiếu receipt) để
--                   đối soát thông thường chuyển nó sang confirmed và nhả khóa.
create or replace function public.recover_hashless_submitting_event(
  p_event_id uuid,
  p_action text,
  p_transaction_hash text default null,
  p_min_age_seconds integer default 600
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.blockchain_events%rowtype;
  v_lock public.blockchain_dispatch_locks%rowtype;
  v_has_lock boolean;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_hash text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'service_role is required';
  end if;
  if p_event_id is null then
    raise exception using errcode = '22023', message = 'event_id is required';
  end if;
  if p_action is null or p_action not in ('requeue', 'attach_hash') then
    raise exception using errcode = '22023', message = 'action must be requeue or attach_hash';
  end if;
  if p_min_age_seconds is null or p_min_age_seconds < 60 or p_min_age_seconds > 86400 then
    raise exception using errcode = '22023', message = 'min_age_seconds must be between 60 and 86400';
  end if;
  if p_action = 'attach_hash' then
    if p_transaction_hash is null or p_transaction_hash !~* '^0x[0-9a-f]{64}$' then
      raise exception using errcode = '22023', message = 'transaction_hash must be a bytes32 hex value';
    end if;
    v_hash := pg_catalog.lower(p_transaction_hash);
  end if;

  select event_row.*
    into v_event
    from public.blockchain_events as event_row
   where event_row.id = p_event_id
   for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'EVENT_NOT_FOUND';
  end if;
  if v_event.tx_status <> 'submitting' or v_event.transaction_hash is not null then
    raise exception using errcode = 'P0001', message = 'EVENT_NOT_HASHLESS_SUBMITTING';
  end if;

  select lock_row.*
    into v_lock
    from public.blockchain_dispatch_locks as lock_row
   where lock_row.event_id = p_event_id
   for update;
  v_has_lock := found;

  if v_has_lock then
    if v_lock.state = 'active' and v_lock.lease_expires_at is not null and v_lock.lease_expires_at > v_now then
      raise exception using errcode = 'P0001', message = 'DISPATCH_IN_PROGRESS';
    end if;
    if v_lock.updated_at > v_now - pg_catalog.make_interval(secs => p_min_age_seconds) then
      raise exception using errcode = 'P0001', message = 'RECOVERY_TOO_RECENT';
    end if;
  end if;

  if p_action = 'requeue' then
    update public.blockchain_events as event_row
       set tx_status = 'pending'
     where event_row.id = p_event_id
       and event_row.tx_status = 'submitting'
       and event_row.transaction_hash is null;

    if v_has_lock then
      update public.blockchain_dispatch_locks as lock_row
         set state = 'available',
             phase = 'idle',
             owner_token = null,
             event_id = null,
             transaction_hash = null,
             acquired_at = null,
             lease_expires_at = null,
             reason = 'Recovered: contract reports the event was never recorded, so it was requeued',
             updated_at = v_now
       where lock_row.chain_id = v_lock.chain_id
         and lock_row.operator_address = v_lock.operator_address
         and lock_row.event_id = p_event_id;
    end if;
    return 'requeued';
  end if;

  -- attach_hash: cần khóa còn owner_token để đối soát thông thường hoàn tất và nhả khóa.
  if not v_has_lock or v_lock.owner_token is null then
    raise exception using errcode = 'P0001', message = 'LOCK_REQUIRED_FOR_ATTACH';
  end if;

  update public.blockchain_events as event_row
     set transaction_hash = v_hash
   where event_row.id = p_event_id
     and event_row.tx_status = 'submitting'
     and event_row.transaction_hash is null;

  update public.blockchain_dispatch_locks as lock_row
     set state = 'expired',
         phase = 'hash_persisted',
         transaction_hash = v_hash,
         lease_expires_at = null,
         reason = 'Recovered: contract reports the event was recorded; verified transaction hash attached',
         updated_at = v_now
   where lock_row.chain_id = v_lock.chain_id
     and lock_row.operator_address = v_lock.operator_address
     and lock_row.event_id = p_event_id;

  return 'hash_attached';
end;
$$;

comment on function public.recover_hashless_submitting_event(uuid, text, text, integer) is
  'Recovers a submitting Outbox event without a transaction hash after the application verified contract state: requeue when the contract never recorded it, or attach a receipt-verified hash when it did.';

alter function public.recover_hashless_submitting_event(uuid, text, text, integer) owner to postgres;
revoke all on function public.recover_hashless_submitting_event(uuid, text, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.recover_hashless_submitting_event(uuid, text, text, integer)
  to service_role;

commit;
