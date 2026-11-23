begin;

-- Phát tín hiệu realtime khi chặng vận chuyển hoặc sự kiện kho thay đổi, để màn phân công, nhập/xuất kho
-- và app shipper tự làm mới mà không cần tải lại trang.
--
-- Tín hiệu chỉ mang tên bảng và loại thao tác, KHÔNG chứa dữ liệu đơn hàng. Trình duyệt nhận tín hiệu rồi
-- gọi lại API có xác thực để lấy dữ liệu thật, nên kênh công khai không làm lộ thông tin.
--   ops:all        : điều phối viên, nhân viên kho, admin
--   ops:user:<id>  : shipper được phân công chặng đó (id ngẫu nhiên, không đoán được)
--
-- Gửi tín hiệu lỗi (ví dụ chưa bật Realtime) không bao giờ được làm hỏng thao tác nghiệp vụ,
-- nên mọi lỗi đều bị nuốt.
create or replace function public.broadcast_ops_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb;
begin
  begin
    v_payload := pg_catalog.jsonb_build_object(
      'table', tg_table_name,
      'op', tg_op,
      'at', pg_catalog.clock_timestamp()
    );

    perform realtime.send(v_payload, 'changed', 'ops:all', false);

    if tg_table_name = 'shipment_legs' then
      if tg_op in ('UPDATE', 'DELETE')
         and old.assigned_staff_id is not null
         and (tg_op = 'DELETE' or new.assigned_staff_id is distinct from old.assigned_staff_id) then
        perform realtime.send(v_payload, 'changed', 'ops:user:' || old.assigned_staff_id::text, false);
      end if;
      if tg_op in ('INSERT', 'UPDATE') and new.assigned_staff_id is not null then
        perform realtime.send(v_payload, 'changed', 'ops:user:' || new.assigned_staff_id::text, false);
      end if;
    end if;
  exception when others then
    null;
  end;

  return null;
end;
$$;

alter function public.broadcast_ops_change() owner to postgres;
revoke all on function public.broadcast_ops_change() from public, anon, authenticated, service_role;

drop trigger if exists ops_realtime_shipment_legs on public.shipment_legs;
create trigger ops_realtime_shipment_legs
  after insert or update or delete on public.shipment_legs
  for each row execute function public.broadcast_ops_change();

drop trigger if exists ops_realtime_warehouse_events on public.warehouse_events;
create trigger ops_realtime_warehouse_events
  after insert on public.warehouse_events
  for each row execute function public.broadcast_ops_change();

commit;
