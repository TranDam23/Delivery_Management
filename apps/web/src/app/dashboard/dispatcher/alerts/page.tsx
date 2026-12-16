// Trang cảnh báo (điều phối).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { AlertsPage } from "@/components/alerts/alerts-page";

/** Trang cảnh báo (điều phối). */
export default function DispatcherAlertsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.DISPATCHER}><RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Cảnh báo"><AlertsPage orderBasePath="/dashboard/dispatcher/orders" /></RolePageShell></AuthGuard>;
}
