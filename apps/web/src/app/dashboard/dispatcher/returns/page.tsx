// Trang yêu cầu trả hàng (điều phối).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { ReturnRequestList } from "@/components/orders/return-request-list";

/** Trang yêu cầu trả hàng. */
export default function DispatcherReturnsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.DISPATCHER}><RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Yêu cầu trả hàng"><ReturnRequestList orderBasePath="/dashboard/dispatcher/orders" /></RolePageShell></AuthGuard>;
}
