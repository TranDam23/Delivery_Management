-- Điều phối viên đang gắn kho phường/xã được chuyển lên kho trung tâm tỉnh
-- tương ứng để phạm vi vận hành bao phủ toàn bộ tỉnh.
with dispatcher_commune_assignments as (
  select
    user_row.id as user_id,
    province_warehouse.id as province_warehouse_id,
    province_warehouse.province
  from public.users as user_row
  join public.roles as role on role.id = user_row.role_id and role.code = 'DISPATCHER'
  join public.warehouses as current_warehouse
    on current_warehouse.id = user_row.warehouse_id
   and current_warehouse.warehouse_level = 'COMMUNE'
  cross join lateral (
    select candidate.id, candidate.province
    from public.warehouses as candidate
    where candidate.warehouse_level = 'PROVINCE'
      and candidate.status = 'active'
      and lower(trim(candidate.province)) = lower(trim(current_warehouse.province))
    order by candidate.code
    limit 1
  ) as province_warehouse
)
update public.users as user_row
set
  warehouse_id = assignment.province_warehouse_id,
  province = assignment.province,
  updated_at = now()
from dispatcher_commune_assignments as assignment
where user_row.id = assignment.user_id
  and user_row.warehouse_id is distinct from assignment.province_warehouse_id;
