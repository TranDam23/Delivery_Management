// Trang yêu cầu trả hàng (quản trị).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { ReturnRequestList } from "@/components/orders/return-request-list";

/** Trang yêu cầu trả hàng. */
export default function AdminReturnsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.ADMIN}><RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Yêu cầu trả hàng"><ReturnRequestList orderBasePath="/dashboard/admin/orders" /></RolePageShell></AuthGuard>;
}
