begin;

create or replace function public.release_blockchain_dispatch_lock(
  p_chain_id bigint,
  p_operator_address text,
  p_owner_token uuid,
  p_event_id uuid,
  p_transaction_hash text,
  p_reason text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_operator_address text;
  v_lock public.blockchain_dispatch_locks%rowtype;
  v_event public.blockchain_events%rowtype;
  v_now timestamptz;
  v_safe_to_release boolean := false;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'service_role is required';
  end if;
  if p_chain_id is null or p_chain_id <= 0 then
    raise exception using errcode = '22023', message = 'chain_id must be positive';
  end if;
  if p_operator_address is null or p_operator_address !~* '^0x[0-9a-f]{40}$' then
    raise exception using errcode = '22023', message = 'operator_address must be an EVM address';
  end if;
  if p_owner_token is null then
    raise exception using errcode = '22023', message = 'owner_token is required';
  end if;
  if p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) = 0
    or pg_catalog.length(p_reason) > 500 then
    raise exception using errcode = '22023', message = 'reason must contain 1 to 500 characters';
  end if;
  if p_event_id is null and p_transaction_hash is not null then
    raise exception using errcode = '22023', message = 'transaction_hash requires an event_id';
  end if;
  if p_transaction_hash is not null and p_transaction_hash !~* '^0x[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'transaction_hash must be a bytes32 hex value';
  end if;

  v_operator_address := pg_catalog.lower(p_operator_address);

  select lock_row.*
    into v_lock
    from public.blockchain_dispatch_locks as lock_row
   where lock_row.chain_id = p_chain_id
     and lock_row.operator_address = v_operator_address
   for update;

  if not found then
    return false;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_lock.owner_token is distinct from p_owner_token then
    return false;
  end if;

  if v_lock.state = 'active'
    and v_lock.lease_expires_at > v_now
    and v_lock.phase = 'acquired'
    and v_lock.event_id is null
    and v_lock.transaction_hash is null
    and p_event_id is null then
    v_safe_to_release := true;
  elsif v_lock.state = 'active'
    and v_lock.lease_expires_at > v_now
    and v_lock.phase = 'claimed'
    and v_lock.event_id = p_event_id
    and v_lock.transaction_hash is null
    and p_event_id is not null
    and p_transaction_hash is null then
    select event_row.*
      into v_event
      from public.blockchain_events as event_row
     where event_row.id = p_event_id
     for update;

    if found
      and v_event.tx_status = 'submitting'
      and v_event.transaction_hash is null then
      update public.blockchain_events as event_row
         set tx_status = 'pending'
       where event_row.id = p_event_id
         and event_row.tx_status = 'submitting'
         and event_row.transaction_hash is null;

      v_safe_to_release := found;
    end if;
  elsif v_lock.phase in ('broadcasting', 'hash_persisted', 'manual_review')
    and v_lock.state in ('active', 'expired', 'manual_review')
    and v_lock.event_id = p_event_id
    and p_event_id is not null
    and p_transaction_hash is not null
    and (v_lock.transaction_hash is null
      or pg_catalog.lower(v_lock.transaction_hash) = pg_catalog.lower(p_transaction_hash)) then
    select event_row.*
      into v_event
      from public.blockchain_events as event_row
     where event_row.id = p_event_id
     for update;

    if found then
      v_now := pg_catalog.clock_timestamp();
      v_safe_to_release := v_event.tx_status in ('confirmed', 'failed')
        and v_event.transaction_hash is not null
        and pg_catalog.lower(v_event.transaction_hash) = pg_catalog.lower(p_transaction_hash);
    end if;
  end if;

  if not v_safe_to_release then
    return false;
  end if;

  v_now := pg_catalog.clock_timestamp();
  update public.blockchain_dispatch_locks as lock_row
     set state = 'available',
         phase = 'idle',
         owner_token = null,
         event_id = null,
         transaction_hash = null,
         acquired_at = null,
         lease_expires_at = null,
         reason = p_reason,
         updated_at = v_now
   where lock_row.chain_id = p_chain_id
     and lock_row.operator_address = v_operator_address
     and lock_row.owner_token = p_owner_token
     and lock_row.state = v_lock.state
     and lock_row.phase = v_lock.phase
     and lock_row.event_id is not distinct from v_lock.event_id
     and lock_row.transaction_hash is not distinct from v_lock.transaction_hash
     and (v_lock.phase not in ('acquired', 'claimed') or lock_row.lease_expires_at > v_now);

  if not found then
    raise exception using errcode = 'P0001', message = 'Dispatcher lock changed during release';
  end if;

  return true;
end;
$$;

comment on function public.release_blockchain_dispatch_lock(bigint, text, uuid, uuid, text, text) is
  'Atomically restores a claimed Outbox event to pending only while its owned lock remains in claimed phase with no transaction hash; broadcasting and unresolved states are never reset.';

alter function public.release_blockchain_dispatch_lock(bigint, text, uuid, uuid, text, text)
  owner to postgres;
revoke all on function public.release_blockchain_dispatch_lock(bigint, text, uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.release_blockchain_dispatch_lock(bigint, text, uuid, uuid, text, text)
  to service_role;

commit;
