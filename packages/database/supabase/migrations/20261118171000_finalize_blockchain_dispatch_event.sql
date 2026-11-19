begin;

create or replace function public.finalize_blockchain_dispatch_event(
  p_chain_id bigint,
  p_operator_address text,
  p_event_id uuid,
  p_expected_transaction_hash text,
  p_final_transaction_hash text,
  p_final_status text,
  p_block_number bigint,
  p_chain_timestamp timestamptz,
  p_owner_token uuid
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
  v_has_lock boolean;
  v_replacement_audited boolean;
  v_now timestamptz;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode = '42501', message = 'service_role is required';
  end if;
  if p_chain_id is null or p_chain_id <= 0 then
    raise exception using errcode = '22023', message = 'chain_id must be positive';
  end if;
  if p_operator_address is null then
    if p_owner_token is not null then
      raise exception using errcode = '22023', message = 'operator_address is required for owner-fenced finalization';
    end if;
  elsif p_operator_address !~* '^0x[0-9a-f]{40}$' then
    raise exception using errcode = '22023', message = 'operator_address must be an EVM address';
  end if;
  if p_event_id is null then
    raise exception using errcode = '22023', message = 'event_id is required';
  end if;
  if p_expected_transaction_hash is null
    or p_expected_transaction_hash !~* '^0x[0-9a-f]{64}$'
    or p_final_transaction_hash is null
    or p_final_transaction_hash !~* '^0x[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'transaction hashes must be bytes32 hex values';
  end if;
  if p_final_status is null or p_final_status not in ('confirmed', 'failed') then
    raise exception using errcode = '22023', message = 'final_status must be confirmed or failed';
  end if;
  if p_block_number is null or p_block_number < 0 then
    raise exception using errcode = '22023', message = 'block_number must be non-negative';
  end if;

  if p_operator_address is not null then
    v_operator_address := pg_catalog.lower(p_operator_address);
  end if;

  select lock_row.*
    into v_lock
    from public.blockchain_dispatch_locks as lock_row
   where lock_row.event_id = p_event_id
   for update;
  v_has_lock := found;

  if v_has_lock then
    if v_lock.chain_id <> p_chain_id
      or (v_operator_address is not null and v_lock.operator_address <> v_operator_address)
      or v_lock.state not in ('active', 'expired', 'manual_review')
      or v_lock.phase not in ('hash_persisted', 'manual_review')
      or pg_catalog.lower(v_lock.transaction_hash) is distinct from pg_catalog.lower(p_expected_transaction_hash)
      or (p_owner_token is not null and v_lock.owner_token is distinct from p_owner_token) then
      return false;
    end if;
  end if;

  select event_row.*
    into v_event
    from public.blockchain_events as event_row
   where event_row.id = p_event_id
   for update;

  if not found then
    return false;
  end if;

  if not v_has_lock then
    if v_event.tx_status = 'submitting'
      or v_event.tx_status <> p_final_status
      or pg_catalog.lower(v_event.transaction_hash) is distinct from pg_catalog.lower(p_final_transaction_hash) then
      return false;
    end if;

    if pg_catalog.lower(p_expected_transaction_hash) = pg_catalog.lower(p_final_transaction_hash) then
      return true;
    end if;

    select exists (
      select 1
        from public.blockchain_dispatch_lock_audit as audit_row
       where audit_row.chain_id = p_chain_id
         and (v_operator_address is null or audit_row.operator_address = v_operator_address)
         and audit_row.old_event_id = p_event_id
         and audit_row.new_event_id = p_event_id
         and pg_catalog.lower(audit_row.old_transaction_hash) = pg_catalog.lower(p_expected_transaction_hash)
         and pg_catalog.lower(audit_row.new_transaction_hash) = pg_catalog.lower(p_final_transaction_hash)
         and (p_owner_token is null
           or (audit_row.old_owner_token = p_owner_token and audit_row.new_owner_token = p_owner_token))
    )
      into v_replacement_audited;
    return v_replacement_audited;
  end if;

  if v_event.tx_status = 'submitting'
    and pg_catalog.lower(v_event.transaction_hash) = pg_catalog.lower(p_expected_transaction_hash) then
    update public.blockchain_events as event_row
       set tx_status = p_final_status,
           transaction_hash = pg_catalog.lower(p_final_transaction_hash),
           block_number = p_block_number,
           chain_timestamp = p_chain_timestamp
     where event_row.id = p_event_id
       and event_row.tx_status = 'submitting'
       and pg_catalog.lower(event_row.transaction_hash) = pg_catalog.lower(p_expected_transaction_hash);

    if not found then
      return false;
    end if;
  elsif v_event.tx_status = p_final_status
    and pg_catalog.lower(v_event.transaction_hash) = pg_catalog.lower(p_final_transaction_hash) then
    null;
  else
    return false;
  end if;

  if v_has_lock then
    v_now := pg_catalog.clock_timestamp();
    if pg_catalog.lower(p_expected_transaction_hash)
      <> pg_catalog.lower(p_final_transaction_hash) then
      update public.blockchain_dispatch_locks as lock_row
         set transaction_hash = pg_catalog.lower(p_final_transaction_hash),
             updated_at = v_now
       where lock_row.chain_id = v_lock.chain_id
         and lock_row.operator_address = v_lock.operator_address
         and lock_row.event_id = p_event_id
         and pg_catalog.lower(lock_row.transaction_hash) = pg_catalog.lower(p_expected_transaction_hash)
         and lock_row.phase in ('hash_persisted', 'manual_review')
         and lock_row.state in ('active', 'expired', 'manual_review')
         and (p_owner_token is null or lock_row.owner_token = p_owner_token);

      if not found then
        raise exception using errcode = 'P0001', message = 'Replacement transaction hash could not be recorded in Dispatcher lock';
      end if;
    end if;

    update public.blockchain_dispatch_locks as lock_row
       set state = 'available',
           phase = 'idle',
           owner_token = null,
           event_id = null,
           transaction_hash = null,
           acquired_at = null,
           lease_expires_at = null,
           reason = 'Verified receipt finalized Outbox as ' || p_final_status,
           updated_at = v_now
     where lock_row.chain_id = v_lock.chain_id
       and lock_row.operator_address = v_lock.operator_address
       and lock_row.event_id = p_event_id
       and pg_catalog.lower(lock_row.transaction_hash) = pg_catalog.lower(p_final_transaction_hash)
       and lock_row.phase in ('hash_persisted', 'manual_review')
       and lock_row.state in ('active', 'expired', 'manual_review')
       and (p_owner_token is null or lock_row.owner_token = p_owner_token);

    if not found then
      raise exception using errcode = 'P0001', message = 'Dispatcher lock changed during finalization';
    end if;
  end if;

  return true;
end;
$$;

comment on function public.finalize_blockchain_dispatch_event(bigint, text, uuid, text, text, text, bigint, timestamptz, uuid) is
  'Finalizes a receipt-verified Outbox event and releases its matching hash-persisted/manual-review lock atomically. A changed final hash is accepted only from the trusted service_role caller after receipt verification. Reconciliation may omit owner_token and operator_address, but cannot finalize a submitting Outbox row without its Mutex.';

alter function public.finalize_blockchain_dispatch_event(bigint, text, uuid, text, text, text, bigint, timestamptz, uuid)
  owner to postgres;
revoke all on function public.finalize_blockchain_dispatch_event(bigint, text, uuid, text, text, text, bigint, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.finalize_blockchain_dispatch_event(bigint, text, uuid, text, text, text, bigint, timestamptz, uuid)
  to service_role;

commit;
