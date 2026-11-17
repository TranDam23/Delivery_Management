-- Keep warehouse operation lists fast as shipment volume grows.
create index if not exists idx_shipment_legs_from_warehouse_sequence_active
  on public.shipment_legs (from_warehouse_id, sequence_no)
  where from_warehouse_id is not null and status <> 'CANCELLED';

create index if not exists idx_shipment_legs_to_warehouse_sequence_active
  on public.shipment_legs (to_warehouse_id, sequence_no)
  where to_warehouse_id is not null and status <> 'CANCELLED';

create index if not exists idx_warehouse_events_warehouse_leg_time
  on public.warehouse_events (warehouse_id, shipment_leg_id, event_time);

-- The statistics API needs a single aggregate, not every COD row transferred to Node.
create index if not exists idx_cod_transactions_collected_amount
  on public.cod_transactions (status) include (amount)
  where status = 'collected';

create or replace function public.sum_collected_cod_amount()
returns numeric
language sql
stable
security invoker
set search_path = ''
as $function$
  select coalesce(sum(amount), 0)::numeric
  from public.cod_transactions
  where status = 'collected'::public.cod_transaction_status;
$function$;

revoke all on function public.sum_collected_cod_amount() from public, anon, authenticated;
grant execute on function public.sum_collected_cod_amount() to service_role;
