// Trang danh sách địa chỉ của liên hệ.

import { AddressListPage } from "@/components/contacts/address-pages";

/** Tham số trang nhận từ đường dẫn. */
interface PageProps {
  params: Promise<{ id: string }>;
}

/** Trang danh sách địa chỉ của liên hệ. */
export default async function ContactAddressesPage({ params }: PageProps): Promise<React.JSX.Element> {
  const { id } = await params;
  return <AddressListPage contactId={id} />;
}

