import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { BlockchainPreflightPanel } from "@/components/admin/blockchain-preflight-panel";

export default function AdminBlockchainPage(): React.JSX.Element {
  return (
    <AuthGuard allowedRole={RoleCode.ADMIN}>
      <RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Blockchain">
        <BlockchainPreflightPanel />
      </RolePageShell>
    </AuthGuard>
  );
}
