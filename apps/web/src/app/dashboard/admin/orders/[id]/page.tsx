// Trang chi tiết đơn (quản trị).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { OrderDetailPage } from "@/components/orders/order-detail";

/** Tham số trang nhận từ đường dẫn. */
interface PageProps {
  params: Promise<{ id: string }>;
}

/** Trang chi tiết đơn (quản trị). */
export default async function AdminOrderDetailRoute({ params }: PageProps): Promise<React.JSX.Element> {
  const { id } = await params;
  return <AuthGuard allowedRole={RoleCode.ADMIN}><RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Đơn hàng"><div className="flex flex-col gap-[18px] px-5 py-6 md:px-8 md:py-8"><OrderDetailPage orderId={id} backHref="/dashboard/admin/orders" /></div></RolePageShell></AuthGuard>;
}
