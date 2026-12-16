// Trang chi tiết đơn của khách.

import { OrderDetailPage } from "@/components/orders/order-detail";

interface OrderPageProps {
  params: Promise<{ id: string }>;
}

/** Trang chi tiết đơn của khách. */
export default async function CustomerOrderDetailPage({ params }: OrderPageProps): Promise<React.JSX.Element> {
  const { id } = await params;
  return <OrderDetailPage orderId={id} />;
}

