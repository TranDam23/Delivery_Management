// Trang đơn trong phạm vi phụ trách.

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { StaffOrdersPage } from "@/components/orders/staff-orders-page";

/** Trang đơn trong phạm vi phụ trách. */
export default function DispatcherOrdersPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.DISPATCHER}><RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Đơn hàng"><StaffOrdersPage basePath="/dashboard/dispatcher/orders" heading="Quản lý đơn hàng" subtitle="Xem và theo dõi các đơn thuộc kho/tỉnh phụ trách." /></RolePageShell></AuthGuard>;
}
