// Trang báo cáo hàng hư hỏng (điều phối).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { DamageReportList } from "@/components/dispatch/damage-report-list";

/** Trang báo cáo hàng hư hỏng. */
export default function DispatcherDamageReportsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.DISPATCHER}><RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Hàng hư hỏng"><DamageReportList orderBasePath="/dashboard/dispatcher/orders" /></RolePageShell></AuthGuard>;
}
