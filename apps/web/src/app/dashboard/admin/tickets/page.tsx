import { RoleCode } from "@delivery/shared";
import { AuthGuard } from "@/components/auth/auth-guard";
import { RolePageShell } from "@/components/dashboard/role-dashboard";
import { TicketManagement } from "@/components/orders/ticket-management";

export default function AdminTicketsPage(): React.JSX.Element {
  return <AuthGuard allowedRole={RoleCode.ADMIN}><RolePageShell roleCode={RoleCode.ADMIN} activeLabel="Ticket hỗ trợ"><TicketManagement orderBasePath="/dashboard/admin/orders" /></RolePageShell></AuthGuard>;
}
