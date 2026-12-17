// Trang duyệt yêu cầu thêm lượng đơn của shipper (điều phối).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { CapacityRequestReview } from "@/components/dispatch/capacity-request-review";

/** Trang yêu cầu thêm đơn của shipper. */
export default function DispatcherCapacityRequestsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.DISPATCHER}><RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Yêu cầu thêm đơn"><CapacityRequestReview /></RolePageShell></AuthGuard>;
}
