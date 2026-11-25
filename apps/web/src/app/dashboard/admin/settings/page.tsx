import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { SystemSettingsPage } from "@/components/admin/system-settings";
import { RolePageShell } from "@/components/dashboard/role-dashboard";

export default function AdminSettingsPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.ADMIN}>
      <RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Cấu hình hệ thống">
        <SystemSettingsPage />
      </RolePageShell>
    </AuthGuard>
  );
}
