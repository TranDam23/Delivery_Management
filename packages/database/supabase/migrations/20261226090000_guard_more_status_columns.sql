-- Siết quyền ở database (bước 1): mở rộng bộ chặn sửa trực tiếp sang các cột trạng thái, thanh toán và phân quyền
-- của những bảng còn hở. Truy cập thẳng database (SQL Editor, psql) bị từ chối DATA_PROTECTED; phiên làm việc của
-- ứng dụng vẫn được phép nhưng mọi thay đổi đều ghi vào nhật ký data_change_log (chuỗi băm).
begin;

-- Đơn hàng: thêm thanh toán phí, phí hoàn, thời điểm hủy.
drop trigger if exists trg_guard_orders on public.orders;
create trigger trg_guard_orders before update or delete on public.orders
  for each row execute function public.guard_protected_change(
    'status_id,cod_amount,total_fee,pickup_warehouse_id,delivery_warehouse_id,tracking_code,shipping_payment_status,shipping_paid_at,shipping_paid_by,shipping_fee_payer,shipping_payment_method,return_fee,cancelled_at');

-- Chặng vận chuyển: trạng thái và kho đi/đến.
drop trigger if exists trg_guard_shipment_legs on public.shipment_legs;
create trigger trg_guard_shipment_legs before update or delete on public.shipment_legs
  for each row execute function public.guard_protected_change('status,from_warehouse_id,to_warehouse_id,is_return');

-- Phân công giao nhận: ai là shipper của đơn.
drop trigger if exists trg_guard_deliveries on public.deliveries;
create trigger trg_guard_deliveries before update or delete on public.deliveries
  for each row execute function public.guard_protected_change('delivery_staff_id,received_at');

-- Tài khoản: vai trò, trạng thái, kho phụ trách, hạn mức shipper (không ghi mật khẩu vào nhật ký).
drop trigger if exists trg_guard_users on public.users;
create trigger trg_guard_users before update or delete on public.users
  for each row execute function public.guard_protected_change('role_id,status,warehouse_id,shipper_type,daily_assignment_limit');

-- Yêu cầu thêm đơn của shipper, yêu cầu trả hàng, báo cáo hư hỏng: các cột quyết định.
drop trigger if exists trg_guard_shipper_capacity_requests on public.shipper_capacity_requests;
create trigger trg_guard_shipper_capacity_requests before update or delete on public.shipper_capacity_requests
  for each row execute function public.guard_protected_change('status,extra_orders');

drop trigger if exists trg_guard_return_requests on public.return_requests;
create trigger trg_guard_return_requests before update or delete on public.return_requests
  for each row execute function public.guard_protected_change('status,cod_action,cod_refunded_at,return_order_id');

drop trigger if exists trg_guard_damage_reports on public.damage_reports;
create trigger trg_guard_damage_reports before update or delete on public.damage_reports
  for each row execute function public.guard_protected_change('fault_status,responsible_user_id,return_approved_at');

commit;
