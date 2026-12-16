// Trang dự đoán rủi ro bằng AI (điều phối).

import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { AiDeliveryInsights } from "@/components/dispatch/ai-delivery-insights";

/** Trang dự đoán rủi ro bằng AI (điều phối). */
export default function DispatcherAiInsightsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.DISPATCHER}><RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Gợi ý AI"><AiDeliveryInsights orderBasePath="/dashboard/dispatcher/orders" escalationPath="/dashboard/dispatcher/escalations" /></RolePageShell></AuthGuard>;
}
