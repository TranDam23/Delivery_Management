// Trang toàn vẹn dữ liệu.

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { DataIntegrityPage } from "@/components/admin/data-integrity-page";
import { RolePageShell } from "@/components/dashboard/role-dashboard";

/** Trang toàn vẹn dữ liệu. */
export default function AdminDataIntegrityPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.ADMIN}>
      <RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Toàn vẹn dữ liệu">
        <DataIntegrityPage />
      </RolePageShell>
    </AuthGuard>
  );
}
