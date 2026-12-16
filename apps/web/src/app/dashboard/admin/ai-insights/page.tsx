// Trang dự đoán rủi ro bằng AI (quản trị).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { AiDeliveryInsights } from "@/components/dispatch/ai-delivery-insights";

/** Trang dự đoán rủi ro bằng AI (quản trị). */
export default function AdminAiInsightsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.ADMIN}><RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Gợi ý AI"><AiDeliveryInsights orderBasePath="/dashboard/admin/orders" canWarn escalationPath="/dashboard/admin/escalations" /></RolePageShell></AuthGuard>;
}
