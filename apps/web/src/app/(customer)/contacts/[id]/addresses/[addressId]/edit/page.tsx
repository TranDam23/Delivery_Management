// Trang sửa địa chỉ của liên hệ.

import { EditAddressPage } from "@/components/contacts/address-pages";

/** Tham số trang nhận từ đường dẫn. */
interface PageProps {
  params: Promise<{ id: string; addressId: string }>;
}

/** Trang sửa địa chỉ của liên hệ. */
export default async function EditContactAddressPage({ params }: PageProps): Promise<React.JSX.Element> {
  const { id, addressId } = await params;
  return <EditAddressPage contactId={id} addressId={addressId} />;
}

