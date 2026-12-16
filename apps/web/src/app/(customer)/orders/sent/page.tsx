// Trang đơn đã gửi.

import { OrderListPage } from "@/components/orders/order-list";

/** Trang đơn đã gửi. */
export default function SentOrdersPage(): React.JSX.Element {
  return <OrderListPage direction="sent" />;
}

