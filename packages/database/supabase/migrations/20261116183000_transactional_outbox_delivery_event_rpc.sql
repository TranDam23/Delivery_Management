alter function public.record_delivery_event_atomic_unchecked(
  uuid, uuid, text, integer, text, double precision, double precision,
  text, text, boolean, uuid, text
) rename to record_delivery_event_atomic_unchecked_legacy;

alter function public.record_delivery_event_atomic_unchecked_legacy(
  uuid, uuid, text, integer, text, double precision, double precision,
  text, text, boolean, uuid, text
) owner to postgres;

revoke all on function public.record_delivery_event_atomic_unchecked_legacy(
  uuid, uuid, text, integer, text, double precision, double precision,
  text, text, boolean, uuid, text
) from public, anon, authenticated, service_role;

create function public.record_delivery_event_atomic_unchecked(
  p_delivery_id uuid,
  p_actor_id uuid,
  p_actor_role_code text,
  p_expected_attempt_no integer,
  p_status_code text,
  p_location_lat double precision,
  p_location_lng double precision,
  p_note text,
  p_image_url text,
  p_cod_collected boolean,
  p_idempotency_key uuid,
  p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_event jsonb;
begin
  v_result := public.record_delivery_event_atomic_unchecked_legacy(
    p_delivery_id,
    p_actor_id,
    p_actor_role_code,
    p_expected_attempt_no,
    p_status_code,
    p_location_lat,
    p_location_lng,
    p_note,
    p_image_url,
    p_cod_collected,
    p_idempotency_key,
    p_request_hash
  );

  if coalesce((v_result ->> 'was_created')::boolean, false) then
    v_event := v_result -> 'event';

    insert into public.blockchain_events (
      delivery_event_id,
      order_id,
      event_type,
      performed_by,
      event_payload,
      tx_status
    ) values (
      (v_event ->> 'id')::uuid,
      (v_event ->> 'order_id')::uuid,
      v_result ->> 'chain_event_type',
      (v_event ->> 'performed_by')::uuid,
      pg_catalog.jsonb_build_object(
        'deliveryEventId', v_event ->> 'id',
        'deliveryId', v_event ->> 'delivery_id',
        'shipmentLegId', v_result ->> 'shipment_leg_id',
        'legType', v_result ->> 'leg_type',
        'isReturn', (v_result ->> 'is_return')::boolean,
        'legAttemptNo', (v_result ->> 'leg_attempt_no')::integer,
        'deliveryAttemptNo', (v_result -> 'attempt' ->> 'attempt_no')::integer,
        'fromStatus', v_result ->> 'from_status',
        'toStatus', v_result ->> 'to_status',
        'note', v_event -> 'note',
        'imageUrl', v_event -> 'image_url',
        'locationLat', v_event -> 'location_lat',
        'locationLng', v_event -> 'location_lng',
        'codCollectedAmount', v_result -> 'cod_collected_amount',
        'eventTime', v_event ->> 'event_time'
      ),
      'pending'
    );
  end if;

  return v_result;
end;
$$;

alter function public.record_delivery_event_atomic_unchecked(
  uuid, uuid, text, integer, text, double precision, double precision,
  text, text, boolean, uuid, text
) owner to postgres;

revoke all on function public.record_delivery_event_atomic_unchecked(
  uuid, uuid, text, integer, text, double precision, double precision,
  text, text, boolean, uuid, text
) from public, anon, authenticated, service_role;
