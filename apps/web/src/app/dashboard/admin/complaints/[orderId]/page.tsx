// Trang xử lý khiếu nại (quản trị).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { FeedbackReview } from "@/components/orders/feedback-review";

/** Trang xử lý khiếu nại (quản trị). */
export default async function AdminComplaintPage({ params }: { params: Promise<{ orderId: string }> }): Promise<React.JSX.Element> {
  const { orderId } = await params;
  return <AuthGuard allowedRole={RoleCode.ADMIN}><RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Thông báo"><FeedbackReview orderId={orderId} /></RolePageShell></AuthGuard>;
}
