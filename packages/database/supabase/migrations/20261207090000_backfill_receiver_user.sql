begin;

-- Gán tài khoản khách hàng nhận cho các đơn cũ: khớp theo số điện thoại của liên hệ người nhận.
-- Chỉ gán khi chưa có người nhận, tài khoản còn hoạt động và có vai trò khách hàng.
-- receiver_user_id không nằm trong các cột được bảo vệ của bảng orders nên không ảnh hưởng nhật ký toàn vẹn.
update public.orders o
set receiver_user_id = u.id
from public.contacts c
join public.users u on u.phone = c.phone
join public.roles r on r.id = u.role_id
where o.receiver_id = c.id
  and o.receiver_user_id is null
  and u.status = 'active'
  and r.code = 'CUSTOMER';

commit;
