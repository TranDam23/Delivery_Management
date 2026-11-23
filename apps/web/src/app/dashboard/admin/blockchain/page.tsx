import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { BlockchainPreflightPanel } from "@/components/admin/blockchain-preflight-panel";
import { BlockchainStuckEvents } from "@/components/admin/blockchain-stuck-events";

export default function AdminBlockchainPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.ADMIN}>
      <RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Blockchain">
        <BlockchainPreflightPanel />
        <div className="mx-auto max-w-[1440px] px-5 pb-8 md:px-8"><BlockchainStuckEvents /></div>
      </RolePageShell>
    </AuthGuard>
  );
}
