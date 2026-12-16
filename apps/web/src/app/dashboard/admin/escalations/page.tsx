// Trang cảnh báo điều phối (quản trị).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { DispatchEscalationPage } from "@/components/dispatch/dispatch-escalation-page";

/** Trang cảnh báo điều phối (quản trị). */
export default function AdminEscalationsPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.ADMIN}>
      <RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Cảnh báo đỏ">
        <DispatchEscalationPage role="admin" orderBasePath="/dashboard/admin/orders" />
      </RolePageShell>
    </AuthGuard>
  );
}
