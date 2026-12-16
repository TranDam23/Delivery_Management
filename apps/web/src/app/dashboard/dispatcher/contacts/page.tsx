// Trang sổ liên hệ (điều phối).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { ContactBookPage } from "@/components/dispatch/contact-book";

/** Trang sổ liên hệ (điều phối). */
export default function DispatcherContactsPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.DISPATCHER}>
      <RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Người gửi/nhận">
        <ContactBookPage />
      </RolePageShell>
    </AuthGuard>
  );
}
