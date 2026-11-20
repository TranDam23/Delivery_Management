import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { TicketManagement } from "@/components/orders/ticket-management";

export default function DispatcherTicketsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.DISPATCHER}><RolePageShell roleCode={RoleCode.DISPATCHER} activeLabel="Ticket hỗ trợ"><TicketManagement orderBasePath="/dashboard/dispatcher/orders" /></RolePageShell></AuthGuard>;
}
