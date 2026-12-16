// Trang phản hồi khách hàng.

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { FeedbackList } from "@/components/admin/feedback-list";

/** Trang phản hồi khách hàng. */
export default function AdminFeedbackPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.ADMIN}><RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Ý kiến khách hàng"><FeedbackList /></RolePageShell></AuthGuard>;
}
