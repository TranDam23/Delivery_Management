// Trang cảnh báo gửi tới điều phối viên.

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { DispatchEscalationPage } from "@/components/dispatch/dispatch-escalation-page";

/** Trang cảnh báo gửi tới điều phối viên. */
export default function DispatcherEscalationsPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.DISPATCHER}>
      <RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Yêu cầu xử lý">
        <DispatchEscalationPage role="dispatcher" orderBasePath="/dashboard/dispatcher/orders" />
      </RolePageShell>
    </AuthGuard>
  );
}
