// Trang đơn bị khóa (quản trị).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { OrderLockPage } from "@/components/dispatch/order-lock-page";

/** Trang đơn bị khóa (quản trị). */
export default function AdminLockedOrdersPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.ADMIN}>
      <RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Đơn bị khóa">
        <OrderLockPage canUnlock orderBasePath="/dashboard/admin/orders" />
      </RolePageShell>
    </AuthGuard>
  );
}
