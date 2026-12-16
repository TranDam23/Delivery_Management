// Trang địa bàn (điều phối).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RegionManagementPage } from "@/components/dispatch/region-management";
import { RolePageShell } from "@/components/dashboard/role-dashboard";

/** Trang địa bàn (điều phối). */
export default function DispatcherRegionsPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.DISPATCHER}>
      <RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Khu vực">
        <RegionManagementPage />
      </RolePageShell>
    </AuthGuard>
  );
}
