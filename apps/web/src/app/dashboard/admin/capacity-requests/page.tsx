// Trang duyệt yêu cầu thêm lượng đơn của shipper (quản trị).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { CapacityRequestReview } from "@/components/dispatch/capacity-request-review";

/** Trang yêu cầu thêm đơn của shipper. */
export default function AdminCapacityRequestsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.ADMIN}><RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Yêu cầu thêm đơn"><CapacityRequestReview /></RolePageShell></AuthGuard>;
}
