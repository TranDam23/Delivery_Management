// Trang in hóa đơn.

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { InvoiceView } from "@/components/orders/invoice-view";

/** Tham số trang nhận từ đường dẫn. */
interface PageProps {
  params: Promise<{ id: string }>;
}

/** Trang in hóa đơn. */
export default async function InvoicePage({ params }: PageProps): Promise<React.JSX.Element> {
  const { id } = await params;
  return <AuthGuard allowedRoles={[RoleCode.CUSTOMER, RoleCode.DISPATCHER, RoleCode.ADMIN]}><InvoiceView orderId={id} /></AuthGuard>;
}
