// Trang đơn bị khóa (điều phối).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { OrderLockPage } from "@/components/dispatch/order-lock-page";

/** Trang đơn bị khóa (điều phối). */
export default function DispatcherLockedOrdersPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.DISPATCHER}>
      <RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Đơn bị khóa">
        <OrderLockPage canUnlock={false} orderBasePath="/dashboard/dispatcher/orders" />
      </RolePageShell>
    </AuthGuard>
  );
}
