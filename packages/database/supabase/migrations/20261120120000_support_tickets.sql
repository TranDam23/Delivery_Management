-- Ticket hỗ trợ/khiếu nại: thêm vòng đời xử lý (tiếp nhận, phản hồi, đóng) và cho
-- khách hàng có tài khoản (người gửi hoặc người nhận) tự tạo ticket từ chi tiết đơn.
-- Người nhận vãng lai vẫn gửi qua OTP email như trước (source = 'recipient').

alter table public.order_feedback
  add column if not exists source text not null default 'recipient',
  add column if not exists submitted_by uuid references public.users(id) on delete set null,
  add column if not exists status text not null default 'open',
  add column if not exists response text,
  add column if not exists handled_by uuid references public.users(id) on delete set null,
  add column if not exists handled_at timestamptz;

alter table public.order_feedback
  add constraint order_feedback_source_check check (source in ('recipient', 'customer')),
  add constraint order_feedback_status_check check (status in ('open', 'in_progress', 'resolved', 'rejected'));

-- Ticket của khách có tài khoản không đi qua OTP nên không có verified_auth_user_id.
alter table public.order_feedback alter column verified_auth_user_id drop not null;
alter table public.order_feedback
  add constraint order_feedback_submitter_check check (
    (source = 'recipient' and verified_auth_user_id is not null)
    or (source = 'customer' and submitted_by is not null)
  );

-- Chỉ ràng buộc "mỗi đơn một đánh giá, một phản ánh" cho kênh người nhận qua OTP;
-- khách có tài khoản có thể mở thêm ticket (giới hạn số lượng ở tầng API).
drop index if exists public.order_feedback_one_review_per_order;
drop index if exists public.order_feedback_one_complaint_per_order;
create unique index order_feedback_one_review_per_order
  on public.order_feedback(order_id) where kind = 'REVIEW' and source = 'recipient';
create unique index order_feedback_one_complaint_per_order
  on public.order_feedback(order_id) where kind = 'COMPLAINT' and source = 'recipient';

create index if not exists order_feedback_status_created_idx
  on public.order_feedback(status, created_at desc) where kind = 'COMPLAINT';
create index if not exists order_feedback_submitted_by_idx
  on public.order_feedback(submitted_by) where submitted_by is not null;
