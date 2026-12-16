begin;

-- Người gửi trả phí bằng VietQR/MoMo phải trả trước: khi nhân viên chưa xác nhận đã nhận tiền thì đơn không được
-- phân công shipper, lấy hàng, qua kho hay giao. Người nhận trả và tiền mặt giữ như cũ (shipper thu).
-- Đơn đã lấy hàng từ trước (đã có chặng chạy) không bị chặn lại giữa đường.
create or replace function public.is_order_awaiting_payment(p_order uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.orders o
    where o.id = p_order
      and o.shipping_fee_payer = 'sender'
      and o.shipping_payment_method in ('vietqr', 'momo')
      and o.shipping_payment_status = 'pending'
      and not exists (
        select 1 from public.shipment_legs l
        where l.order_id = o.id and l.status in ('IN_PROGRESS', 'COMPLETED')
      )
  );
$$;

create or replace function public.block_unpaid_shipment_leg()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_order_awaiting_payment(new.order_id) then
    return new;
  end if;
  if (new.assigned_staff_id is not null
        and (tg_op = 'INSERT' or new.assigned_staff_id is distinct from old.assigned_staff_id))
     or (tg_op = 'UPDATE' and new.status is distinct from old.status and new.status in ('IN_PROGRESS', 'COMPLETED')) then
    raise exception 'ORDER_AWAITING_PAYMENT: đơn đang chờ xác nhận thanh toán phí vận chuyển';
  end if;
  return new;
end;
$$;
create trigger trg_block_unpaid_shipment_leg
  before insert or update on public.shipment_legs
  for each row execute function public.block_unpaid_shipment_leg();

create or replace function public.block_unpaid_warehouse_event()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.is_order_awaiting_payment(new.order_id) then
    raise exception 'ORDER_AWAITING_PAYMENT: đơn đang chờ xác nhận thanh toán phí vận chuyển';
  end if;
  return new;
end;
$$;
create trigger trg_block_unpaid_warehouse_event
  before insert on public.warehouse_events
  for each row execute function public.block_unpaid_warehouse_event();

-- Báo cho Admin và điều phối viên kho lấy hàng khi có đơn chờ xác nhận tiền; báo khách khi đã xác nhận.
create or replace function public.notify_shipping_prepayment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_title text;
  v_message text;
begin
  if new.shipping_fee_payer is distinct from 'sender'
     or new.shipping_payment_method is null
     or new.shipping_payment_method not in ('vietqr', 'momo') then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.shipping_payment_status = 'pending' and new.shipping_payment_status = 'paid' then
    perform public.notify_order_customers(new.id, 'Đã xác nhận thanh toán',
      'Đơn ' || new.tracking_code || ' đã được xác nhận nhận phí vận chuyển và bắt đầu xử lý.', 'system');
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_title := 'Đơn mới chờ xác nhận thanh toán';
    v_message := 'Đơn ' || new.tracking_code || ' chờ xác nhận tiền phí vận chuyển. Chưa phân công được cho đến khi xác nhận.';
  elsif old.shipping_transferred_at is null and new.shipping_transferred_at is not null then
    v_title := 'Khách báo đã chuyển khoản';
    v_message := 'Đơn ' || new.tracking_code || ': kiểm tra tài khoản theo nội dung ' || new.tracking_code || ' rồi xác nhận.';
  else
    return new;
  end if;

  insert into public.notifications (user_id, order_id, type, title, message)
  select u.id, new.id, 'system', v_title, v_message
  from public.users u
  join public.roles r on r.id = u.role_id
  where u.status = 'active'
    and (r.code = 'ADMIN' or (r.code = 'DISPATCHER' and u.warehouse_id = new.pickup_warehouse_id));
  return new;
end;
$$;
create trigger trg_notify_shipping_prepayment
  after insert or update of shipping_payment_status, shipping_transferred_at on public.orders
  for each row execute function public.notify_shipping_prepayment();

-- Khách vãng lai: người gửi được chọn VietQR/MoMo (trả trước). Người nhận trả thì chỉ tiền mặt.
do $$
declare
  v_def text;
  v_old constant text := 'v_fee_payer not in (''sender'', ''receiver'') or v_payment_method is distinct from ''cash''';
  v_new constant text := 'v_fee_payer not in (''sender'', ''receiver'') or v_payment_method not in (''cash'', ''vietqr'', ''momo'') or (v_fee_payer = ''receiver'' and v_payment_method <> ''cash'')';
begin
  select pg_get_functiondef('public.create_guest_order(jsonb)'::regprocedure) into v_def;
  if position(v_old in v_def) = 0 then
    raise exception 'create_guest_order khác bản dự kiến, không sửa được';
  end if;
  execute replace(v_def, v_old, v_new);
end;
$$;

revoke all on function public.is_order_awaiting_payment(uuid) from public, anon, authenticated;
grant execute on function public.is_order_awaiting_payment(uuid) to service_role;

commit;
