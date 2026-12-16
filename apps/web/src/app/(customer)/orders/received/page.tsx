// Trang đơn nhận.

import { OrderListPage } from "@/components/orders/order-list";

/** Trang đơn nhận. */
export default function ReceivedOrdersPage(): React.JSX.Element {
  return <OrderListPage direction="received" />;
}

