create or replace function public.materialize_delivery_event_outbox_hash(
  p_delivery_event_id uuid,
  p_expected_payload jsonb,
  p_computed_hash text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_expected_payload is null
    or pg_catalog.jsonb_typeof(p_expected_payload) <> 'object' then
    raise exception using
      errcode = '22023',
      message = 'Expected outbox payload must be a JSON object';
  end if;

  if p_computed_hash is null
    or p_computed_hash !~ '^0x[0-9a-fA-F]{64}$' then
    raise exception using
      errcode = '22023',
      message = 'Computed outbox hash must be a bytes32 hex value';
  end if;

  update public.blockchain_events
     set event_data_hash = p_computed_hash
   where delivery_event_id = p_delivery_event_id
     and tx_status = 'pending'
     and transaction_hash is null
     and event_data_hash is null
     and event_payload = p_expected_payload;

  return found;
end;
$$;

alter function public.materialize_delivery_event_outbox_hash(uuid, jsonb, text)
  owner to postgres;

revoke all on function public.materialize_delivery_event_outbox_hash(uuid, jsonb, text)
  from public, anon, authenticated;

grant execute on function public.materialize_delivery_event_outbox_hash(uuid, jsonb, text)
  to service_role;
