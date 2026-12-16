// Trang sửa liên hệ.

import { ContactFormPage } from "@/components/contacts/contact-form";

/** Tham số trang nhận từ đường dẫn. */
interface PageProps {
  params: Promise<{ id: string }>;
}

/** Trang sửa liên hệ. */
export default async function EditContactPage({ params }: PageProps): Promise<React.JSX.Element> {
  const { id } = await params;
  return <ContactFormPage contactId={id} />;
}

