begin;

create or replace function public.transition_blockchain_dispatch_lock(
  p_chain_id bigint,
  p_operator_address text,
  p_owner_token uuid,
  p_expected_phase text,
  p_next_phase text,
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
  v_new_transaction_hash text;
  v_allowed_transition boolean;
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
  if p_owner_token is null or p_event_id is null then
    raise exception using errcode = '22023', message = 'owner_token and event_id are required';
  end if;
  if p_expected_phase is null or p_next_phase is null then
    raise exception using errcode = '22023', message = 'expected_phase and next_phase are required';
  end if;

  v_allowed_transition :=
    (p_expected_phase = 'acquired' and p_next_phase = 'claimed')
    or (p_expected_phase = 'claimed' and p_next_phase = 'broadcasting')
    or (p_expected_phase = 'broadcasting' and p_next_phase in ('hash_persisted', 'manual_review'))
    or (p_expected_phase = 'hash_persisted' and p_next_phase = 'manual_review');

  if not v_allowed_transition then
    raise exception using errcode = '22023', message = 'dispatcher lock phase transition is not allowed';
  end if;

  if p_next_phase = 'hash_persisted' then
    if p_transaction_hash is null or p_transaction_hash !~* '^0x[0-9a-f]{64}$' then
      raise exception using errcode = '22023', message = 'transaction_hash must be a bytes32 hex value';
    end if;
    if p_reason is not null then
      raise exception using errcode = '22023', message = 'reason is only accepted for manual_review';
    end if;
    v_new_transaction_hash := pg_catalog.lower(p_transaction_hash);
  elsif p_next_phase = 'manual_review' then
    if p_reason is null or pg_catalog.length(pg_catalog.btrim(p_reason)) = 0
      or pg_catalog.length(p_reason) > 500 then
      raise exception using errcode = '22023', message = 'manual_review requires a reason of 1 to 500 characters';
    end if;
    if p_transaction_hash is not null then
      raise exception using errcode = '22023', message = 'transaction_hash is only accepted for hash_persisted';
    end if;
    v_new_transaction_hash := null;
  else
    if p_transaction_hash is not null or p_reason is not null then
      raise exception using errcode = '22023', message = 'transaction_hash and reason are not accepted for this transition';
    end if;
    v_new_transaction_hash := null;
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

  if v_lock.state <> 'active'
    or v_lock.owner_token is distinct from p_owner_token
    or v_lock.phase <> p_expected_phase
    or v_lock.lease_expires_at <= v_now then
    return false;
  end if;

  if p_expected_phase = 'acquired' then
    if v_lock.event_id is not null or v_lock.transaction_hash is not null then
      return false;
    end if;
  elsif v_lock.event_id is distinct from p_event_id then
    return false;
  end if;

  select event_row.*
    into v_event
    from public.blockchain_events as event_row
   where event_row.id = p_event_id
   for update;

  if not found then
    return false;
  end if;

  if p_expected_phase = 'acquired' and p_next_phase = 'claimed' then
    if v_event.tx_status <> 'pending' or v_event.transaction_hash is not null then
      return false;
    end if;

    update public.blockchain_events as event_row
       set tx_status = 'submitting'
     where event_row.id = p_event_id
       and event_row.tx_status = 'pending'
       and event_row.transaction_hash is null;

    if not found then
      return false;
    end if;
  elsif p_next_phase = 'broadcasting'
    and (v_event.tx_status <> 'submitting' or v_event.transaction_hash is not null) then
    return false;
  end if;

  if p_next_phase = 'manual_review'
    and v_event.tx_status <> 'submitting' then
    return false;
  end if;

  if p_next_phase = 'hash_persisted' then
    if v_event.tx_status not in ('submitting', 'confirmed', 'failed') then
      return false;
    end if;
    if v_event.transaction_hash is not null
      and pg_catalog.lower(v_event.transaction_hash) <> v_new_transaction_hash then
      return false;
    end if;

    if v_event.transaction_hash is null then
      if v_event.tx_status <> 'submitting' then
        return false;
      end if;

      update public.blockchain_events as event_row
         set transaction_hash = v_new_transaction_hash
       where event_row.id = p_event_id
         and event_row.tx_status = 'submitting'
         and event_row.transaction_hash is null;

      if not found then
        raise exception using errcode = 'P0001', message = 'Outbox transaction hash could not be persisted';
      end if;
    end if;
  elsif p_next_phase = 'manual_review'
    and p_expected_phase = 'hash_persisted'
    and (pg_catalog.lower(v_event.transaction_hash) is distinct from pg_catalog.lower(v_lock.transaction_hash)
      or v_event.tx_status <> 'submitting') then
    return false;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update public.blockchain_dispatch_locks as lock_row
     set state = case when p_next_phase = 'manual_review' then 'manual_review' else 'active' end,
         phase = p_next_phase,
         event_id = p_event_id,
         transaction_hash = case
           when p_next_phase = 'hash_persisted' then v_new_transaction_hash
           else lock_row.transaction_hash
         end,
         lease_expires_at = case
           when p_next_phase = 'manual_review' then null
           else lock_row.lease_expires_at
         end,
         reason = case when p_next_phase = 'manual_review' then p_reason else null end,
         updated_at = v_now
   where lock_row.chain_id = p_chain_id
     and lock_row.operator_address = v_operator_address
     and lock_row.state = 'active'
     and lock_row.owner_token = p_owner_token
     and lock_row.phase = p_expected_phase
     and lock_row.lease_expires_at > v_now
     and (
       (p_expected_phase = 'acquired'
         and lock_row.event_id is null
         and lock_row.transaction_hash is null)
       or (p_expected_phase <> 'acquired'
         and lock_row.event_id = p_event_id)
     );

  if not found then
    raise exception using errcode = 'P0001', message = 'Dispatcher lock changed during phase transition';
  end if;

  return true;
end;
$$;

comment on function public.transition_blockchain_dispatch_lock(bigint, text, uuid, text, text, uuid, text, text) is
  'Atomically claims a pending Outbox row during acquired-to-claimed; other phase transitions retain their existing conditions.';

alter function public.transition_blockchain_dispatch_lock(bigint, text, uuid, text, text, uuid, text, text)
  owner to postgres;
revoke all on function public.transition_blockchain_dispatch_lock(bigint, text, uuid, text, text, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.transition_blockchain_dispatch_lock(bigint, text, uuid, text, text, uuid, text, text)
  to service_role;

commit;
