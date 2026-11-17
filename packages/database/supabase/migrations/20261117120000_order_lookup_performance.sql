-- Index common list filters and detail-page timelines.
create index if not exists idx_orders_created_at_id
  on public.orders (created_at desc, id desc);

create index if not exists idx_orders_status_created_at_id
  on public.orders (status_id, created_at desc, id desc);

create index if not exists idx_orders_sender_user_created_at_id
  on public.orders (sender_user_id, created_at desc, id desc)
  where sender_user_id is not null;

create index if not exists idx_orders_receiver_user_created_at_id
  on public.orders (receiver_user_id, created_at desc, id desc)
  where receiver_user_id is not null;

create index if not exists idx_shipment_legs_staff_order
  on public.shipment_legs (assigned_staff_id, order_id)
  where assigned_staff_id is not null;

create index if not exists idx_deliveries_staff_order_without_leg
  on public.deliveries (delivery_staff_id, order_id)
  where shipment_leg_id is null;

create index if not exists idx_delivery_events_order_time_id
  on public.delivery_events (order_id, event_time, id);

create index if not exists idx_warehouse_events_order_time_id
  on public.warehouse_events (order_id, event_time, id);

create index if not exists idx_shipment_legs_last_mile_lookup
  on public.shipment_legs (order_id, leg_type, is_return, sequence_no desc);

create or replace function public.search_orders_page_scoped(
  p_customer_user_id uuid,
  p_customer_direction text,
  p_warehouse_ids uuid[],
  p_delivery_staff_id uuid,
  p_status_code text,
  p_search text,
  p_created_from timestamptz,
  p_created_before timestamptz,
  p_page integer,
  p_page_size integer
)
returns table (order_id uuid, total_count bigint)
language plpgsql
stable
security invoker
set search_path = ''
as $function$
declare
  v_search_pattern text;
begin
  if p_page is null or p_page < 1 or p_page > 10000
    or p_page_size is null or p_page_size < 1 or p_page_size > 100 then
    raise exception 'Invalid order page';
  end if;
  if p_search is not null and length(p_search) > 100 then
    raise exception 'Order search term is too long';
  end if;
  if p_created_from is not null and p_created_before is not null
    and p_created_from >= p_created_before then
    raise exception 'Invalid order date range';
  end if;
  if p_customer_direction is not null and p_customer_direction not in ('sent', 'received') then
    raise exception 'Invalid order direction';
  end if;

  if p_search is not null and p_search <> '' then
    v_search_pattern := '%' || replace(replace(replace(p_search, '!', '!!'), '%', '!%'), '_', '!_') || '%';
  end if;

  if v_search_pattern is null then
    return query
    with filtered as materialized (
      select o.id, o.created_at
        from public.orders as o
        join public.order_statuses as status on status.id = o.status_id
       where (p_status_code is null or status.code = p_status_code)
         and (p_created_from is null or o.created_at >= p_created_from)
         and (p_created_before is null or o.created_at < p_created_before)
         and (
           p_customer_user_id is null
           or (p_customer_direction = 'sent' and o.sender_user_id = p_customer_user_id)
           or (p_customer_direction = 'received' and o.receiver_user_id = p_customer_user_id)
           or (p_customer_direction is null and (o.sender_user_id = p_customer_user_id or o.receiver_user_id = p_customer_user_id))
         )
         and (
           p_warehouse_ids is null
           or o.pickup_warehouse_id = any(p_warehouse_ids)
           or o.delivery_warehouse_id = any(p_warehouse_ids)
           or exists (
             select 1 from public.shipment_legs as leg
              where leg.order_id = o.id
                and (leg.from_warehouse_id = any(p_warehouse_ids) or leg.to_warehouse_id = any(p_warehouse_ids))
           )
         )
         and (
           p_delivery_staff_id is null
           or exists (
             select 1 from public.deliveries as delivery
              where delivery.order_id = o.id
                and delivery.delivery_staff_id = p_delivery_staff_id
                and delivery.shipment_leg_id is null
           )
           or exists (
             select 1 from public.shipment_legs as leg
              where leg.order_id = o.id and leg.assigned_staff_id = p_delivery_staff_id
           )
         )
    ),
    page_rows as (
      select filtered.id, filtered.created_at
        from filtered
       order by filtered.created_at desc, filtered.id desc
       limit p_page_size
      offset (p_page - 1) * p_page_size
    ),
    totals as (select count(*) as total_count from filtered)
    select page_rows.id, totals.total_count
      from totals
      left join page_rows on true
     order by page_rows.created_at desc nulls last, page_rows.id desc;
  else
    return query
    with filtered as materialized (
      select o.id, o.created_at
        from public.orders as o
        join public.order_statuses as status on status.id = o.status_id
        left join public.contacts as sender on sender.id = o.sender_id
        left join public.contacts as receiver on receiver.id = o.receiver_id
       where (p_status_code is null or status.code = p_status_code)
         and (p_created_from is null or o.created_at >= p_created_from)
         and (p_created_before is null or o.created_at < p_created_before)
         and (
           p_customer_user_id is null
           or (p_customer_direction = 'sent' and o.sender_user_id = p_customer_user_id)
           or (p_customer_direction = 'received' and o.receiver_user_id = p_customer_user_id)
           or (p_customer_direction is null and (o.sender_user_id = p_customer_user_id or o.receiver_user_id = p_customer_user_id))
         )
         and (
           p_warehouse_ids is null
           or o.pickup_warehouse_id = any(p_warehouse_ids)
           or o.delivery_warehouse_id = any(p_warehouse_ids)
           or exists (
             select 1 from public.shipment_legs as leg
              where leg.order_id = o.id
                and (leg.from_warehouse_id = any(p_warehouse_ids) or leg.to_warehouse_id = any(p_warehouse_ids))
           )
         )
         and (
           p_delivery_staff_id is null
           or exists (
             select 1 from public.deliveries as delivery
              where delivery.order_id = o.id
                and delivery.delivery_staff_id = p_delivery_staff_id
                and delivery.shipment_leg_id is null
           )
           or exists (
             select 1 from public.shipment_legs as leg
              where leg.order_id = o.id and leg.assigned_staff_id = p_delivery_staff_id
           )
         )
         and (
           o.tracking_code ilike v_search_pattern escape '!'
           or sender.name ilike v_search_pattern escape '!'
           or sender.phone ilike v_search_pattern escape '!'
           or receiver.name ilike v_search_pattern escape '!'
           or receiver.phone ilike v_search_pattern escape '!'
         )
    ),
    page_rows as (
      select filtered.id, filtered.created_at
        from filtered
       order by filtered.created_at desc, filtered.id desc
       limit p_page_size
      offset (p_page - 1) * p_page_size
    ),
    totals as (select count(*) as total_count from filtered)
    select page_rows.id, totals.total_count
      from totals
      left join page_rows on true
     order by page_rows.created_at desc nulls last, page_rows.id desc;
  end if;
end;
$function$;

revoke all on function public.search_orders_page_scoped(
  uuid, text, uuid[], uuid, text, text, timestamptz, timestamptz, integer, integer
) from public, anon, authenticated;
grant execute on function public.search_orders_page_scoped(
  uuid, text, uuid[], uuid, text, text, timestamptz, timestamptz, integer, integer
) to service_role;
