-- Sửa đơn và hủy đơn có điều kiện (quy tắc 3.1.3.3 và 3.1.3.6).
-- Mọi kiểm tra trạng thái nằm trong cùng giao dịch với khóa hàng `for update`
-- để không có cuộc đua giữa lúc kiểm tra và lúc ghi.

insert into public.order_statuses (code, name, description, is_final)
values ('CANCELLED', 'Đã hủy', 'Đơn hàng đã bị hủy trước khi bắt đầu vận chuyển', true)
on conflict (code) do nothing;

alter table public.orders
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid references public.users(id) on delete set null,
  add column if not exists refund_note text;

comment on column public.orders.refund_note is
  'Ghi chú hoàn phí vận chuyển khi hủy đơn đã thu phí hoặc đã báo chuyển khoản.';

-- ---------------------------------------------------------------------------
-- Hủy đơn: chỉ ở CREATED / PENDING_ASSIGNMENT và chưa chặng nào bắt đầu chạy.
-- ---------------------------------------------------------------------------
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

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  select code into v_code from public.order_statuses where id = v_order.status_id;
  if v_code is null or v_code not in ('CREATED', 'PENDING_ASSIGNMENT') then
    raise exception 'ORDER_NOT_CANCELLABLE:%', coalesce(v_code, 'UNKNOWN');
  end if;

  if exists (
    select 1 from public.shipment_legs
    where order_id = p_order_id and status in ('IN_PROGRESS', 'COMPLETED', 'FAILED')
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

  update public.shipment_legs
     set status = 'CANCELLED'
   where order_id = p_order_id and status in ('PENDING', 'ASSIGNED');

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

-- ---------------------------------------------------------------------------
-- Sửa đơn.
--   CREATED / PENDING_ASSIGNMENT: sửa đủ (hàng hóa, COD, dịch vụ, phí, ghi chú, SĐT).
--   ASSIGNED: chỉ ghi chú và SĐT người nhận.
--   Trạng thái khác: không sửa.
-- p_changes có thể chứa: note, receiver_phone, cod_amount, service_type, total_fee.
-- p_items (nếu khác null) thay toàn bộ danh sách hàng hóa.
-- ---------------------------------------------------------------------------
create or replace function public.update_order_details(
  p_order_id uuid,
  p_changes jsonb,
  p_items jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_code text;
  v_full boolean;
  v_old_phone text;
  v_old_items jsonb;
  v_new_fee numeric;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'ORDER_NOT_FOUND';
  end if;

  select code into v_code from public.order_statuses where id = v_order.status_id;
  if v_code in ('CREATED', 'PENDING_ASSIGNMENT') then
    v_full := true;
  elsif v_code = 'ASSIGNED' then
    v_full := false;
  else
    raise exception 'ORDER_NOT_EDITABLE:%', coalesce(v_code, 'UNKNOWN');
  end if;

  if not v_full and (
    p_items is not null
    or p_changes ? 'cod_amount'
    or p_changes ? 'service_type'
    or p_changes ? 'total_fee'
  ) then
    raise exception 'ORDER_EDIT_FIELD_LOCKED';
  end if;

  if v_full and p_changes ? 'total_fee' then
    v_new_fee := (p_changes ->> 'total_fee')::numeric;
    if v_new_fee is distinct from v_order.total_fee
       and (v_order.shipping_payment_status = 'paid' or v_order.shipping_transferred_at is not null) then
      raise exception 'SHIPPING_FEE_LOCKED';
    end if;
  end if;

  select a.phone into v_old_phone
    from public.addresses a where a.id = v_order.delivery_address_id;

  select coalesce(jsonb_agg(to_jsonb(i) - 'order_id'), '[]'::jsonb) into v_old_items
    from public.order_items i where i.order_id = p_order_id;

  if p_changes ? 'receiver_phone' then
    update public.addresses
       set phone = p_changes ->> 'receiver_phone', updated_at = now()
     where id = v_order.delivery_address_id;
  end if;

  update public.orders
     set note = case when p_changes ? 'note' then nullif(btrim(p_changes ->> 'note'), '') else note end,
         cod_amount = case when v_full and p_changes ? 'cod_amount' then (p_changes ->> 'cod_amount')::numeric else cod_amount end,
         service_type = case when v_full and p_changes ? 'service_type' then p_changes ->> 'service_type' else service_type end,
         total_fee = case when v_full and p_changes ? 'total_fee' then (p_changes ->> 'total_fee')::numeric else total_fee end,
         updated_at = now()
   where id = p_order_id;

  if v_full and p_items is not null then
    delete from public.order_items where order_id = p_order_id;
    insert into public.order_items (order_id, item_name, item_type, quantity, weight, length, width, height, declared_value, note)
    select p_order_id, r.item_name, r.item_type, coalesce(r.quantity, 1), r.weight, r.length, r.width, r.height, r.declared_value, r.note
      from jsonb_to_recordset(p_items) as r(
        item_name text, item_type text, quantity integer, weight numeric, length numeric,
        width numeric, height numeric, declared_value numeric, note text
      );
  end if;

  return jsonb_build_object(
    'tracking_code', v_order.tracking_code,
    'status', v_code,
    'mode', case when v_full then 'full' else 'limited' end,
    'old', jsonb_build_object(
      'note', v_order.note,
      'cod_amount', v_order.cod_amount,
      'service_type', v_order.service_type,
      'total_fee', v_order.total_fee,
      'receiver_phone', v_old_phone,
      'items', v_old_items
    )
  );
end;
$$;

revoke all on function public.cancel_order(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.update_order_details(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.cancel_order(uuid, uuid, text, text) to service_role;
grant execute on function public.update_order_details(uuid, jsonb, jsonb) to service_role;
