begin;

create or replace function public.create_order_with_items(
  p_order jsonb,
  p_items jsonb,
  p_idempotency_key uuid,
  p_request_hash text
)
returns table (
  id uuid,
  tracking_code text,
  qr_code text,
  pickup_warehouse_id uuid,
  delivery_warehouse_id uuid,
  was_created boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result record;
  v_result_count integer := 0;
  v_updated_rows integer;
begin
  for v_result in
    select
      legacy_result.id,
      legacy_result.tracking_code,
      legacy_result.qr_code,
      legacy_result.pickup_warehouse_id,
      legacy_result.delivery_warehouse_id,
      legacy_result.was_created
    from public.create_order_with_items_legacy(
      p_order,
      p_items,
      p_idempotency_key,
      p_request_hash
    ) as legacy_result
  loop
    v_result_count := v_result_count + 1;
    if v_result_count > 1 then
      raise exception 'Legacy order RPC returned more than one row';
    end if;

    if v_result.was_created then
      if p_order ? 'blockchain_event'
        and not exists (
          select 1
            from public.blockchain_events as outbox_event
           where outbox_event.order_id = v_result.id
             and outbox_event.event_type = 'ORDER_CREATED'
             and outbox_event.event_data_hash = p_order #>> '{blockchain_event,event_data_hash}'
             and outbox_event.event_payload = p_order #> '{blockchain_event,event_payload}'
             and outbox_event.performed_by = (p_order ->> 'created_by')::uuid
        ) then
        raise exception 'ORDER_CREATED outbox was not created with the requested metadata';
      end if;

      update public.orders as target_order
         set order_created_outbox_required = p_order ? 'blockchain_event'
       where target_order.id = v_result.id;

      get diagnostics v_updated_rows = row_count;
      if v_updated_rows <> 1 then
        raise exception 'Could not set ORDER_CREATED outbox requirement';
      end if;
    end if;

    return query
      select
        v_result.id,
        v_result.tracking_code,
        v_result.qr_code,
        v_result.pickup_warehouse_id,
        v_result.delivery_warehouse_id,
        v_result.was_created;
  end loop;

  if v_result_count = 0 then
    raise exception 'Legacy order RPC returned no rows';
  end if;
end;
$$;

commit;
