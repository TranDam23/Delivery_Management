// Trang thêm địa chỉ cho liên hệ.

import { NewAddressPage } from "@/components/contacts/address-pages";

/** Tham số trang nhận từ đường dẫn. */
interface PageProps {
  params: Promise<{ id: string }>;
}

/** Trang thêm địa chỉ cho liên hệ. */
export default async function NewContactAddressPage({ params }: PageProps): Promise<React.JSX.Element> {
  const { id } = await params;
  return <NewAddressPage contactId={id} />;
}

