// Trang báo cáo hàng hư hỏng (quản trị).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { DamageReportList } from "@/components/dispatch/damage-report-list";

/** Trang báo cáo hàng hư hỏng. */
export default function AdminDamageReportsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.ADMIN}><RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Hàng hư hỏng"><DamageReportList orderBasePath="/dashboard/admin/orders" /></RolePageShell></AuthGuard>;
}
