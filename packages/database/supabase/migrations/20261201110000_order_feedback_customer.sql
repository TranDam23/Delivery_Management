-- Khách đăng nhập gửi ý kiến về đơn đã giao. Dùng lại bảng order_feedback
-- (đã có cho người nhận không có tài khoản) và bổ sung phân loại, vai trò người gửi.
alter table public.order_feedback
  add column if not exists category text
    check (category is null or category in ('SHIPPER_ATTITUDE', 'DELIVERY_TIME', 'PACKAGE_CONDITION', 'OTHER')),
  add column if not exists author_role text
    check (author_role is null or author_role in ('SENDER', 'RECEIVER', 'GUEST_RECEIVER'));

-- Mỗi người chỉ gửi một ý kiến mỗi loại cho mỗi đơn (trước đây là mỗi đơn).
drop index if exists public.order_feedback_one_review_per_order;
drop index if exists public.order_feedback_one_complaint_per_order;
create unique index order_feedback_one_review_per_author
  on public.order_feedback(order_id, verified_auth_user_id) where kind = 'REVIEW';
create unique index order_feedback_one_complaint_per_author
  on public.order_feedback(order_id, verified_auth_user_id) where kind = 'COMPLAINT';
create index if not exists order_feedback_rating_created_idx
  on public.order_feedback(rating, created_at desc);

-- RLS đã bật và đã thu hồi quyền anon/authenticated ở migration trước; mọi truy cập
-- đi qua API dùng service role sau khi kiểm tra quyền.
alter table public.order_feedback enable row level security;
revoke all on public.order_feedback from anon, authenticated;
