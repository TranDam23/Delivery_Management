// Trang thông báo của khách hàng.

import { RoleCode } from "@delivery/shared";
import { NotificationCenter } from "@/components/notifications/notification-center";

/** Trang thông báo của khách hàng. */
export default function CustomerNotificationsPage(): React.JSX.Element {
  return <NotificationCenter role={RoleCode.CUSTOMER} />;
}
