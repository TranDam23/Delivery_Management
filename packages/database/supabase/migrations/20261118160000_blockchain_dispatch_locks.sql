begin;

create table public.blockchain_dispatch_locks (
  chain_id bigint not null check (chain_id > 0),
  operator_address text not null
    check (operator_address ~ '^0x[0-9a-f]{40}$'),
  state text not null default 'available'
    check (state in ('available', 'active', 'expired', 'manual_review')),
  phase text not null default 'idle'
    check (phase in ('idle', 'acquired', 'claimed', 'broadcasting', 'hash_persisted', 'manual_review')),
  owner_token uuid,
  event_id uuid references public.blockchain_events (id) on delete restrict,
  transaction_hash text
    check (transaction_hash is null or transaction_hash ~* '^0x[0-9a-f]{64}$'),
  acquired_at timestamptz,
  lease_expires_at timestamptz,
  reason text,
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (chain_id, operator_address),
  unique (owner_token),
  check (
    (state = 'available'
      and phase = 'idle'
      and owner_token is null
      and event_id is null
      and transaction_hash is null
      and lease_expires_at is null)
    or (state = 'active'
      and owner_token is not null
      and lease_expires_at is not null
      and (
        (phase = 'acquired' and event_id is null and transaction_hash is null)
        or (phase in ('claimed', 'broadcasting') and event_id is not null and transaction_hash is null)
        or (phase = 'hash_persisted' and event_id is not null and transaction_hash is not null)
      ))
    or (state = 'expired'
      and lease_expires_at is null
      and (
        (phase = 'acquired' and owner_token is null and event_id is null and transaction_hash is null)
        or (phase = 'claimed' and owner_token is null and event_id is not null and transaction_hash is null)
        or (phase = 'hash_persisted' and owner_token is not null and event_id is not null and transaction_hash is not null)
      ))
    or (state = 'manual_review'
      and phase = 'manual_review'
      and owner_token is not null
      and event_id is not null
      and lease_expires_at is null)
  )
);

create unique index blockchain_dispatch_locks_event_id_idx
  on public.blockchain_dispatch_locks (event_id)
  where event_id is not null;

comment on table public.blockchain_dispatch_locks is
  'Cross-instance operator-wallet dispatch mutex. Lock changes are only available through the SECURITY DEFINER RPCs.';
comment on column public.blockchain_dispatch_locks.phase is
  'Workers must commit claimed-to-broadcasting successfully before any Polygon RPC call. PostgreSQL cannot fence a worker already authorized to broadcast.';

create table public.blockchain_dispatch_lock_audit (
  id bigint generated always as identity primary key,
  chain_id bigint not null,
  operator_address text not null,
  action text not null,
  old_owner_token uuid,
  new_owner_token uuid,
  old_event_id uuid,
  new_event_id uuid,
  old_transaction_hash text,
  new_transaction_hash text,
  old_state text,
  new_state text not null,
  old_phase text,
  new_phase text not null,
  old_lease_expires_at timestamptz,
  new_lease_expires_at timestamptz,
  old_reason text,
  new_reason text,
  actor_role text not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp()
);

create index blockchain_dispatch_lock_audit_key_created_idx
  on public.blockchain_dispatch_lock_audit (chain_id, operator_address, created_at desc);

alter table public.blockchain_dispatch_locks enable row level security;
alter table public.blockchain_dispatch_lock_audit enable row level security;

revoke all on table public.blockchain_dispatch_locks
  from public, anon, authenticated, service_role;
revoke all on table public.blockchain_dispatch_lock_audit
  from public, anon, authenticated, service_role;

grant select on table public.blockchain_dispatch_locks to service_role;
grant select on table public.blockchain_dispatch_lock_audit to service_role;

create or replace function public.audit_blockchain_dispatch_lock_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.blockchain_dispatch_lock_audit (
    chain_id,
    operator_address,
    action,
    old_owner_token,
    new_owner_token,
    old_event_id,
    new_event_id,
    old_transaction_hash,
    new_transaction_hash,
    old_state,
    new_state,
    old_phase,
    new_phase,
    old_lease_expires_at,
    new_lease_expires_at,
    old_reason,
    new_reason,
    actor_role
  ) values (
    new.chain_id,
    new.operator_address,
    tg_op,
    case when tg_op = 'INSERT' then null else old.owner_token end,
    new.owner_token,
    case when tg_op = 'INSERT' then null else old.event_id end,
    new.event_id,
    case when tg_op = 'INSERT' then null else old.transaction_hash end,
    new.transaction_hash,
    case when tg_op = 'INSERT' then null else old.state end,
    new.state,
    case when tg_op = 'INSERT' then null else old.phase end,
    new.phase,
    case when tg_op = 'INSERT' then null else old.lease_expires_at end,
    new.lease_expires_at,
    case when tg_op = 'INSERT' then null else old.reason end,
    new.reason,
    coalesce(auth.role(), 'database')
  );
  return new;
end;
$$;

alter function public.audit_blockchain_dispatch_lock_change() owner to postgres;
revoke all on function public.audit_blockchain_dispatch_lock_change()
  from public, anon, authenticated, service_role;

create trigger blockchain_dispatch_lock_audit_trigger
after insert or update on public.blockchain_dispatch_locks
for each row execute function public.audit_blockchain_dispatch_lock_change();

create or replace function public.acquire_blockchain_dispatch_lock(
  p_chain_id bigint,
  p_operator_address text,
  p_owner_token uuid,
  p_lease_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_operator_address text;
  v_lock public.blockchain_dispatch_locks%rowtype;
  v_now timestamptz;
  v_lease_expires_at timestamptz;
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
  if p_lease_seconds is null or p_lease_seconds < 10 or p_lease_seconds > 900 then
    raise exception using errcode = '22023', message = 'lease_seconds must be between 10 and 900';
  end if;

  v_operator_address := pg_catalog.lower(p_operator_address);

  insert into public.blockchain_dispatch_locks (
    chain_id,
    operator_address
  ) values (
    p_chain_id,
    v_operator_address
  )
  on conflict (chain_id, operator_address) do nothing;

  select lock_row.*
    into v_lock
    from public.blockchain_dispatch_locks as lock_row
   where lock_row.chain_id = p_chain_id
     and lock_row.operator_address = v_operator_address
   for update;

  if not found then
    raise exception using errcode = 'P0001', message = 'dispatcher lock row could not be loaded';
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_lease_expires_at := v_now + pg_catalog.make_interval(secs => p_lease_seconds);

  if v_lock.state = 'active'
    and v_lock.owner_token = p_owner_token
    and v_lock.lease_expires_at > v_now then
    update public.blockchain_dispatch_locks as lock_row
       set lease_expires_at = v_lease_expires_at,
           updated_at = v_now
     where lock_row.chain_id = p_chain_id
       and lock_row.operator_address = v_operator_address
       and lock_row.state = 'active'
       and lock_row.owner_token = p_owner_token
       and lock_row.lease_expires_at > v_now
    returning lock_row.* into v_lock;

    return pg_catalog.jsonb_build_object(
      'acquired', true,
      'state', v_lock.state,
      'phase', v_lock.phase,
      'event_id', v_lock.event_id,
      'transaction_hash', v_lock.transaction_hash,
      'lease_expires_at', v_lock.lease_expires_at,
      'reason', v_lock.reason
    );
  end if;

  if v_lock.state = 'active' and v_lock.lease_expires_at <= v_now then
    if v_lock.phase in ('acquired', 'claimed') then
      update public.blockchain_dispatch_locks as lock_row
         set state = 'expired',
             owner_token = null,
             lease_expires_at = null,
             reason = 'Lease expired before the broadcasting phase',
             updated_at = v_now
       where lock_row.chain_id = p_chain_id
         and lock_row.operator_address = v_operator_address
         and lock_row.state = 'active'
         and lock_row.lease_expires_at <= v_now
         and lock_row.phase in ('acquired', 'claimed')
      returning lock_row.* into v_lock;
    elsif v_lock.phase = 'broadcasting' then
      update public.blockchain_dispatch_locks as lock_row
         set state = 'manual_review',
             phase = 'manual_review',
             lease_expires_at = null,
             reason = 'Lease expired after entering the broadcast boundary; transaction outcome may be unknown',
             updated_at = v_now
       where lock_row.chain_id = p_chain_id
         and lock_row.operator_address = v_operator_address
         and lock_row.state = 'active'
         and lock_row.lease_expires_at <= v_now
         and lock_row.phase = 'broadcasting'
      returning lock_row.* into v_lock;
    elsif v_lock.phase = 'hash_persisted' then
      update public.blockchain_dispatch_locks as lock_row
         set state = 'expired',
             lease_expires_at = null,
             reason = 'Lease expired after transaction hash persistence; explicit safe release is required',
             updated_at = v_now
       where lock_row.chain_id = p_chain_id
         and lock_row.operator_address = v_operator_address
         and lock_row.state = 'active'
         and lock_row.lease_expires_at <= v_now
         and lock_row.phase = 'hash_persisted'
      returning lock_row.* into v_lock;
    end if;

    return pg_catalog.jsonb_build_object(
      'acquired', false,
      'state', v_lock.state,
      'phase', v_lock.phase,
      'event_id', v_lock.event_id,
      'transaction_hash', v_lock.transaction_hash,
      'lease_expires_at', v_lock.lease_expires_at,
      'reason', v_lock.reason
    );
  end if;

  if v_lock.state = 'available'
    or (v_lock.state = 'expired' and v_lock.phase in ('acquired', 'claimed')) then
    update public.blockchain_dispatch_locks as lock_row
       set state = 'active',
           phase = 'acquired',
           owner_token = p_owner_token,
           event_id = null,
           transaction_hash = null,
           acquired_at = v_now,
           lease_expires_at = v_lease_expires_at,
           reason = null,
           updated_at = v_now
     where lock_row.chain_id = p_chain_id
       and lock_row.operator_address = v_operator_address
       and (
         lock_row.state = 'available'
         or (lock_row.state = 'expired' and lock_row.phase in ('acquired', 'claimed'))
       )
    returning lock_row.* into v_lock;

    return pg_catalog.jsonb_build_object(
      'acquired', true,
      'state', v_lock.state,
      'phase', v_lock.phase,
      'event_id', v_lock.event_id,
      'transaction_hash', v_lock.transaction_hash,
      'lease_expires_at', v_lock.lease_expires_at,
      'reason', v_lock.reason
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'acquired', false,
    'state', v_lock.state,
    'phase', v_lock.phase,
    'event_id', v_lock.event_id,
    'transaction_hash', v_lock.transaction_hash,
    'lease_expires_at', v_lock.lease_expires_at,
    'reason', v_lock.reason
  );
end;
$$;

comment on function public.acquire_blockchain_dispatch_lock(bigint, text, uuid, integer) is
  'Atomically acquires or renews the operator-wallet lock. Expired broadcasting/hash_persisted locks are never made available automatically.';

alter function public.acquire_blockchain_dispatch_lock(bigint, text, uuid, integer)
  owner to postgres;
revoke all on function public.acquire_blockchain_dispatch_lock(bigint, text, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.acquire_blockchain_dispatch_lock(bigint, text, uuid, integer)
  to service_role;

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
    if v_lock.event_id is not null then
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

  if p_next_phase in ('claimed', 'broadcasting')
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
     and (p_expected_phase = 'acquired' and lock_row.event_id is null
       or p_expected_phase <> 'acquired' and lock_row.event_id = p_event_id);

  if not found then
    raise exception using errcode = 'P0001', message = 'Dispatcher lock changed during phase transition';
  end if;

  return true;
end;
$$;

comment on function public.transition_blockchain_dispatch_lock(bigint, text, uuid, text, text, uuid, text, text) is
  'Advances only approved, owner-fenced phases. Broadcasting must be committed before the caller may contact Polygon; hash persistence and Outbox update are atomic.';

alter function public.transition_blockchain_dispatch_lock(bigint, text, uuid, text, text, uuid, text, text)
  owner to postgres;
revoke all on function public.transition_blockchain_dispatch_lock(bigint, text, uuid, text, text, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.transition_blockchain_dispatch_lock(bigint, text, uuid, text, text, uuid, text, text)
  to service_role;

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

    if found then
      v_now := pg_catalog.clock_timestamp();
      v_safe_to_release := v_event.tx_status = 'submitting'
        and v_event.transaction_hash is null;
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
  'Releases before broadcasting or after the matching Outbox transaction has a confirmed/failed result. Lease expiry alone never releases broadcasting/manual_review locks.';

alter function public.release_blockchain_dispatch_lock(bigint, text, uuid, uuid, text, text)
  owner to postgres;
revoke all on function public.release_blockchain_dispatch_lock(bigint, text, uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.release_blockchain_dispatch_lock(bigint, text, uuid, uuid, text, text)
  to service_role;

commit;
