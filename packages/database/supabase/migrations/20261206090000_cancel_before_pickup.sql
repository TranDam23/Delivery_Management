begin;

-- Cho hủy đơn tới trước khi shipper lấy hàng: thêm trạng thái ASSIGNED (đã phân công nhưng chưa lấy).
-- Từ PICKED_UP trở đi, hoặc đã có chặng chạy, thì không hủy được nữa.
create or replace function public.cancel_order(
  p_order_id uuid,
  p_actor uuid,
  p_reason text,
  p_refund_note text default null
)
returns table (tracking_code text, previous_status text, refund_required boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_code text;
  v_cancelled_status uuid;
  v_refund boolean;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_refund_note text := nullif(btrim(coalesce(p_refund_note, '')), '');
begin
  if v_reason is null then
    raise exception 'CANCEL_REASON_REQUIRED';
  end if;

  -- Khóa chặng trước rồi mới khóa đơn, cùng thứ tự với RPC ghi sự kiện giao nhận,
  -- để khách hủy đúng lúc shipper bấm "Đã lấy hàng" không gây deadlock.
  perform 1 from public.shipment_legs l where l.order_id = p_order_id order by l.id for update;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  select code into v_code from public.order_statuses where id = v_order.status_id;
  if v_code is null or v_code not in ('CREATED', 'PENDING_ASSIGNMENT', 'ASSIGNED') then
    raise exception 'ORDER_NOT_CANCELLABLE:%', coalesce(v_code, 'UNKNOWN');
  end if;

  if exists (
    select 1 from public.shipment_legs l
    where l.order_id = p_order_id and l.status in ('IN_PROGRESS', 'COMPLETED', 'FAILED')
      -- Lần lấy hàng thất bại thì hàng vẫn ở người gửi nên vẫn hủy được.
      and not (l.leg_type = 'PICKUP' and l.status = 'FAILED')
  ) then
    raise exception 'ORDER_TRANSPORT_STARTED';
  end if;

  v_refund := v_order.shipping_payment_status = 'paid' or v_order.shipping_transferred_at is not null;
  if v_refund and v_refund_note is null then
    raise exception 'REFUND_NOTE_REQUIRED';
  end if;

  select id into v_cancelled_status from public.order_statuses where code = 'CANCELLED';
  if v_cancelled_status is null then
    raise exception 'CANCELLED_STATUS_NOT_FOUND';
  end if;

  -- Báo cho shipper đã được giao việc để họ không đi lấy đơn đã hủy.
  insert into public.notifications (user_id, order_id, type, title, message)
  select distinct l.assigned_staff_id, p_order_id, 'system', 'Đơn đã hủy',
         'Đơn ' || v_order.tracking_code || ' đã bị hủy, bạn không cần lấy hàng nữa.'
  from public.shipment_legs l
  where l.order_id = p_order_id and l.status = 'ASSIGNED' and l.assigned_staff_id is not null;

  update public.shipment_legs l
     set status = 'CANCELLED'
   where l.order_id = p_order_id and l.status in ('PENDING', 'ASSIGNED', 'FAILED');

  update public.orders
     set status_id = v_cancelled_status,
         cancel_reason = v_reason,
         cancelled_at = now(),
         cancelled_by = p_actor,
         refund_note = case when v_refund then v_refund_note else null end,
         updated_at = now()
   where id = p_order_id;

  return query select v_order.tracking_code, v_code, v_refund;
end;
$$;

revoke all on function public.cancel_order(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.cancel_order(uuid, uuid, text, text) to service_role;

commit;
