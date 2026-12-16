// Trang yêu cầu điều chỉnh dữ liệu.

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { CorrectionManager } from "@/components/corrections/correction-manager";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { PageHeader } from "@/components/layout/page-header";

/** Trang yêu cầu điều chỉnh dữ liệu. */
export default function DispatcherCorrectionsPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.DISPATCHER}>
      <RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Điều chỉnh dữ liệu">
        <div className="mx-auto max-w-[1100px] px-5 py-6 md:px-8 md:py-8">
          <PageHeader heading="Điều chỉnh dữ liệu" subtitle="Gửi yêu cầu điều chỉnh dữ liệu đơn hàng kèm lý do. Admin sẽ duyệt trước khi áp dụng." />
          <div className="mt-5">
            <CorrectionManager canReview={false} />
          </div>
        </div>
      </RolePageShell>
    </AuthGuard>
  );
}
