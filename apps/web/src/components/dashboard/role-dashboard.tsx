// Khung bảng điều khiển theo vai trò.

"use client";

import { RoleCode, type RoleCode as RoleCodeType } from "@delivery/shared";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Bell,
  ChevronRight,
  ClipboardList,
  Clock3,
  Banknote,
  Landmark,
  FileCheck2,
  LayoutDashboard,
  MapPin,
  PackageCheck,
  Route,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Truck,
  Users,
  Warehouse as WarehouseIcon,
  WalletCards,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { DeliveryHomePage } from "@/components/delivery/delivery-home";
import { useScrollMemory } from "@/lib/use-scroll-memory";
import { AuthGuard } from "@/components/auth/auth-guard";
import { LogoutButton } from "@/components/auth/logout-button";
import { CustomerHome } from "@/components/dashboard/customer-home";
import { ROLE_LABEL } from "@/lib/role-routing";
import { AutoAssignPanel } from "@/components/dispatch/auto-assign-panel";
import { MobileNavDrawer } from "@/components/layout/mobile-nav-drawer";
import { NotificationUnreadBadge } from "@/components/notifications/unread-badge";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime, statusLabel, type OrderListItem } from "@/lib/order-ui";

interface RoleDashboardProps {
  roleCode: RoleCodeType;
  heading: string;
  subtitle: string;
  description: string;
}

export interface NavItem {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  badge?: string;
  href?: string;
  query?: Record<string, string>;
  excludeQuery?: Record<string, string>;
}

/** Ô hiển thị một chỉ số. */
interface Metric {
  label: string;
  value: string;
  detail: string;
  icon: LucideIcon;
  tone: "yellow" | "green" | "blue" | "red";
}

export const ADMIN_NAV: NavItem[] = [
  { label: "Tổng quan", icon: LayoutDashboard, active: true, href: "/dashboard/admin" },
  { label: "Đơn hàng", icon: ClipboardList, href: "/dashboard/admin/orders" },
  { label: "Kho & tuyến", icon: MapPin, href: "/dashboard/admin/warehouses" },
  { label: "Khu vực", icon: MapPin, href: "/dashboard/admin/regions" },
  { label: "Ngoại lệ vận chuyển", icon: AlertTriangle, href: "/dashboard/admin/exceptions" },
  { label: "Bảng giá", icon: Landmark, href: "/dashboard/admin/pricing" },
  { label: "Người dùng", icon: Users, href: "/dashboard/admin/users", excludeQuery: { role: "DELIVERY_STAFF" } },
  { label: "Nhân viên giao hàng", icon: Truck, href: "/dashboard/admin/users", query: { role: "DELIVERY_STAFF" } },
  { label: "Blockchain", icon: ShieldCheck, href: "/dashboard/admin/blockchain" },
  { label: "Toàn vẹn dữ liệu", icon: ShieldCheck, href: "/dashboard/admin/data-integrity" },
  { label: "COD & Đối soát", icon: WalletCards, href: "/dashboard/admin/cod" },
  { label: "Phiếu nộp tiền", icon: Banknote, href: "/dashboard/admin/handovers" },
  { label: "Tài khoản nhận tiền", icon: Landmark, href: "/dashboard/admin/payment-accounts" },
  { label: "Thống kê", icon: BarChart3, href: "/dashboard/admin/stats" },
  { label: "Cảnh báo", icon: AlertTriangle, href: "/dashboard/admin/alerts" },
  { label: "Ý kiến khách hàng", icon: Bell, href: "/dashboard/admin/feedback" },
  { label: "Yêu cầu trả hàng", icon: PackageCheck, href: "/dashboard/admin/returns" },
  { label: "Yêu cầu thêm đơn", icon: Truck, href: "/dashboard/admin/capacity-requests" },
  { label: "Hàng hư hỏng", icon: AlertTriangle, href: "/dashboard/admin/damage-reports" },
  { label: "Gợi ý AI", icon: Sparkles, href: "/dashboard/admin/ai-insights" },
  { label: "Cảnh báo đỏ", icon: AlertTriangle, href: "/dashboard/admin/escalations" },
  { label: "Đơn bị khóa", icon: AlertTriangle, href: "/dashboard/admin/locked-orders" },
  { label: "Nhật ký thao tác", icon: FileCheck2, href: "/dashboard/admin/audit-logs" },
  { label: "Cấu hình hệ thống", icon: Settings, href: "/dashboard/admin/settings" },
  { label: "Thông báo", icon: Bell, href: "/dashboard/admin/notifications" },
  { label: "Hồ sơ cá nhân", icon: Settings, href: "/dashboard/admin/account" },
];

export const DISPATCHER_NAV: NavItem[] = [
  { label: "Tổng quan", icon: LayoutDashboard, active: true, href: "/dashboard/dispatcher" },
  { label: "Đơn hàng", icon: ClipboardList, href: "/dashboard/dispatcher/orders" },
  { label: "Tạo đơn hộ", icon: PackageCheck, href: "/dashboard/dispatcher/create-order" },
  { label: "Người gửi/nhận", icon: Users, href: "/dashboard/dispatcher/contacts" },
  { label: "Kho & tuyến", icon: MapPin, href: "/dashboard/dispatcher/warehouses" },
  { label: "Khu vực", icon: MapPin, href: "/dashboard/dispatcher/regions" },
  { label: "Ngoại lệ vận chuyển", icon: AlertTriangle, href: "/dashboard/dispatcher/exceptions" },
  { label: "Yêu cầu trả hàng", icon: PackageCheck, href: "/dashboard/dispatcher/returns" },
  { label: "Yêu cầu thêm đơn", icon: Truck, href: "/dashboard/dispatcher/capacity-requests" },
  { label: "Hàng hư hỏng", icon: AlertTriangle, href: "/dashboard/dispatcher/damage-reports" },
  { label: "Chờ phân công", icon: Clock3 },
  { label: "Giao nhận", icon: PackageCheck },
  { label: "Tài xế", icon: Truck },
  { label: "Theo dõi realtime", icon: Activity },
  { label: "COD & Đối soát", icon: WalletCards, href: "/dashboard/dispatcher/cod" },
  { label: "Phiếu nộp tiền", icon: Banknote, href: "/dashboard/dispatcher/handovers" },
  { label: "Hoàn hàng", icon: Route },
  { label: "Thống kê", icon: BarChart3, href: "/dashboard/dispatcher/stats" },
  { label: "Cảnh báo", icon: AlertTriangle, href: "/dashboard/dispatcher/alerts" },
  { label: "Điều chỉnh dữ liệu", icon: FileCheck2, href: "/dashboard/dispatcher/corrections" },
  { label: "Gợi ý AI", icon: Sparkles, href: "/dashboard/dispatcher/ai-insights" },
  { label: "Yêu cầu xử lý", icon: AlertTriangle, href: "/dashboard/dispatcher/escalations" },
  { label: "Đơn bị khóa", icon: AlertTriangle, href: "/dashboard/dispatcher/locked-orders" },
  { label: "Thông báo", icon: Bell, href: "/dashboard/dispatcher/notifications" },
  { label: "Tài khoản", icon: Settings, href: "/dashboard/dispatcher/account" },
];

export const WAREHOUSE_STAFF_NAV: NavItem[] = [
  { label: "Tổng quan", icon: LayoutDashboard, href: "/dashboard/warehouse" },
  { label: "Vận hành kho", icon: WarehouseIcon, href: "/dashboard/warehouse/operations" },
  { label: "Phiếu nộp tiền", icon: Banknote, href: "/dashboard/warehouse/handovers" },
  { label: "Thông báo", icon: Bell, href: "/dashboard/warehouse/notifications" },
  { label: "Tài khoản", icon: Settings, href: "/dashboard/warehouse/account" },
];

const METRIC_ICON_TONE: Record<Metric["tone"], string> = {
  yellow: "bg-dt-yellow/10 text-dt-yellow",
  green: "bg-dt-green/10 text-dt-green",
  blue: "bg-sky-400/10 text-sky-300",
  red: "bg-dt-red/10 text-red-300",
};

const STATUS_TONE: Record<"success" | "warning" | "danger" | "muted", string> = {
  success: "bg-dt-green/10 text-dt-green",
  warning: "bg-dt-yellow/10 text-dt-yellow",
  danger: "bg-dt-red/10 text-red-300",
  muted: "bg-white/5 text-dt-muted",
};

/** Nhãn trạng thái. */
function StatusPill({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: keyof typeof STATUS_TONE;
}): React.JSX.Element {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-medium ${STATUS_TONE[tone]}`}>{children}</span>;
}

/** Thẻ hiển thị một chỉ số. */
function MetricCard({ metric }: { metric: Metric }): React.JSX.Element {
  const Icon = metric.icon;

  return (
    <article className="rounded-dt border border-dt-border bg-dt-panel p-4">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs text-dt-muted">{metric.label}</p>
        <span className={`flex h-8 w-8 items-center justify-center rounded-md ${METRIC_ICON_TONE[metric.tone]}`}>
          <Icon size={16} strokeWidth={1.8} />
        </span>
      </div>
      <p className="mt-4 text-2xl font-semibold tracking-tight text-dt-text">{metric.value}</p>
      <p className="mt-1 text-[10px] text-dt-muted">{metric.detail}</p>
    </article>
  );
}

/** Logo và tên hệ thống. */
function Brand(): React.JSX.Element {
  return (
    <div className="flex items-center gap-3">
      <span className="flex h-9 w-9 items-center justify-center rounded-md bg-dt-yellow text-sm font-black text-dt-bg">DT</span>
      <div>
        <p className="text-[15px] font-semibold tracking-tight text-dt-text">DeliverTrust</p>
        <p className="mt-0.5 text-[9px] uppercase tracking-[0.18em] text-dt-muted">Deliver. Track. Verify.</p>
      </div>
    </div>
  );
}

/** Đường dẫn của mục điều hướng. */
function navHref(item: NavItem): string | undefined {
  if (!item.href) return undefined;
  const url = new URL(item.href, "http://localhost");
  Object.entries(item.query ?? {}).forEach(([key, value]) => url.searchParams.set(key, value));
  return `${url.pathname}${url.search}`;
}

/** Khung bảng điều khiển theo vai trò. */
export function DesktopSidebar({
  navItems,
  roleCode,
  activeLabel,
}: {
  navItems: NavItem[];
  roleCode: RoleCodeType;
  activeLabel?: string;
}): React.JSX.Element {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Giữ nguyên vị trí cuộn của menu khi chuyển trang (mỗi trang dựng lại thanh menu từ đầu).
  const navScroll = useScrollMemory(`dt-sidebar-scroll:${roleCode}`);
  const content = (
    <>
      <div className="shrink-0 px-5 pb-5 pt-6">
        <Brand />
      </div>
      <div className="mx-5 border-t border-dt-border" />
      <div ref={navScroll.ref} onScroll={navScroll.onScroll} className="px-4 pb-4 pt-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-y-contain">
        <p className="px-3 text-[9px] font-semibold uppercase tracking-[0.16em] text-dt-muted">Không gian làm việc</p>
        <nav className="mt-3 space-y-1" aria-label={`Điều hướng ${ROLE_LABEL[roleCode]}`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const itemUrl = item.href ? new URL(item.href, "http://localhost") : null;
            const matchesPath = itemUrl
              ? pathname === itemUrl.pathname
                || (itemUrl.pathname !== "/dashboard/admin"
                  && itemUrl.pathname !== "/dashboard/dispatcher"
                  && itemUrl.pathname !== "/dashboard/warehouse"
                  && pathname.startsWith(`${itemUrl.pathname}/`))
              : false;
            const matchesQuery = itemUrl
              ? Object.entries(item.query ?? {}).every(([key, value]) => searchParams.get(key) === value)
                && Object.entries(item.excludeQuery ?? {}).every(([key, value]) => searchParams.get(key) !== value)
              : false;
            const active = item.href
              ? Boolean(matchesPath && matchesQuery)
              : Boolean(activeLabel && item.label === activeLabel);
            const content = (
              <div
                key={item.label}
                className={`flex items-center justify-between rounded-md px-3 py-2.5 text-[11px] transition ${
                  active ? "bg-dt-yellow text-dt-bg" : "text-dt-muted hover:bg-dt-panel2 hover:text-dt-text"
                }`}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <Icon size={15} strokeWidth={1.8} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge ? (
                  <span className={`rounded-full px-1.5 py-0.5 text-[9px] ${active ? "bg-black/15 text-dt-bg" : "bg-dt-panel text-dt-muted"}`}>
                    {item.badge}
                  </span>
                ) : item.label === "Thông báo" ? <NotificationUnreadBadge /> : null}
              </div>
            );
            return item.href ? <Link key={item.label} href={navHref(item) ?? item.href} className="block">{content}</Link> : content;
          })}
        </nav>
      </div>
      <div className="mt-auto shrink-0 border-t border-dt-border px-5 py-5">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-dt-panel2 text-[10px] font-semibold text-dt-yellow">AD</span>
          <div className="min-w-0">
            <p className="truncate text-[11px] font-medium text-dt-text">Tài khoản hiện tại</p>
            <p className="truncate text-[10px] text-dt-muted">{ROLE_LABEL[roleCode]}</p>
          </div>
        </div>
        <LogoutButton />
      </div>
    </>
  );

  return (
    <>
      <aside className="hidden w-[246px] shrink-0 flex-col border-r border-dt-border bg-dt-side print:!hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:self-start lg:overflow-hidden">
        {content}
      </aside>
      <MobileNavDrawer brand={<Brand />}>{content}</MobileNavDrawer>
    </>
  );
}

/** Khung chung cho các trang nghiệp vụ của admin/điều phối viên. */
export function RolePageShell({
  roleCode,
  activeLabel,
  children,
}: {
  roleCode: RoleCodeType;
  activeLabel: string;
  children: React.ReactNode;
}): React.JSX.Element {
  const navItems = roleCode === RoleCode.ADMIN
    ? ADMIN_NAV
    : roleCode === RoleCode.DISPATCHER
      ? DISPATCHER_NAV
      : WAREHOUSE_STAFF_NAV;

  return (
    <div className="flex min-h-screen flex-col bg-dt-bg text-dt-text lg:flex-row">
      <DesktopSidebar navItems={navItems} roleCode={roleCode} activeLabel={activeLabel} />
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  );
}

/** Trang chủ trên máy tính theo vai trò. */
function DesktopHome({
  roleCode,
  navItems,
  heading,
  subtitle,
  description,
  metrics,
  children,
}: RoleDashboardProps & { navItems: NavItem[]; metrics: Metric[]; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="flex min-h-screen flex-col bg-dt-bg text-dt-text lg:flex-row">
      <DesktopSidebar navItems={navItems} roleCode={roleCode} />
      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-[1440px] px-5 py-6 md:px-8 md:py-8">
          <header className="flex flex-col gap-5 border-b border-dt-border pb-6 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-dt-yellow">{ROLE_LABEL[roleCode]}</p>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight md:text-[28px]">{heading}</h1>
              <p className="mt-2 max-w-2xl text-xs leading-5 text-dt-muted">{subtitle}</p>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden h-9 min-w-[210px] items-center gap-2 rounded-md border border-dt-border bg-dt-panel px-3 text-[11px] text-dt-muted md:flex">
                <Search size={15} strokeWidth={1.8} />
                Tìm kiếm nhanh...
                <span className="ml-auto rounded bg-dt-panel2 px-1.5 py-0.5 text-[9px]">Ctrl K</span>
              </div>
              <Link href={`/dashboard/${roleCode === RoleCode.ADMIN ? "admin" : "dispatcher"}/notifications`} aria-label="Thông báo" className="relative flex h-9 w-9 items-center justify-center rounded-md border border-dt-border bg-dt-panel text-dt-muted hover:text-dt-text">
                <Bell size={16} strokeWidth={1.8} />
                <NotificationUnreadBadge dot />
              </Link>
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-dt-yellow text-[10px] font-bold text-dt-bg">AD</span>
            </div>
          </header>

          <div className="mt-5 flex items-start gap-3 rounded-dt border border-dt-border bg-dt-panel px-4 py-3">
            <Activity className="mt-0.5 shrink-0 text-dt-yellow" size={15} strokeWidth={1.8} />
            <p className="text-[11px] leading-5 text-dt-muted">{description}</p>
          </div>

          <AutoAssignPanel roleCode={roleCode} />

          <section className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Chỉ số tổng quan">
            {metrics.map((metric) => <MetricCard key={metric.label} metric={metric} />)}
          </section>

          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}

interface AdminStats {
  inProgressOrders: number;
  deliveredOrders: number;
  system?: { activeUsers?: number; openAlerts?: number };
}

interface AdminAlert {
  id: string;
  title: string;
  message: string;
  detected_at: string;
  status: string;
  orders: { tracking_code: string } | { tracking_code: string }[] | null;
}

interface AdminOrdersResponse {
  items: OrderListItem[];
  total: number;
}

/** Lấy bản ghi quan hệ, dù là mảng hay object. */
function relationValue<T>(value: T | T[] | null | undefined): T | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] ?? null : value;
}

/** Trang chủ quản trị viên. */
function AdminHome(props: RoleDashboardProps): React.JSX.Element {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [alerts, setAlerts] = useState<AdminAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** Tải số liệu bảng điều khiển. */
  const loadDashboard = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const [statsResult, ordersResult, alertsResult] = await Promise.all([
        apiFetch<AdminStats>("/api/stats?period=day&summary=true"),
        apiFetch<AdminOrdersResponse>("/api/orders?page=1&pageSize=4"),
        apiFetch<{ items: AdminAlert[]; total: number }>("/api/alerts?page=1&status=open"),
      ]);
      setStats({
        ...statsResult,
        system: { ...statsResult.system, openAlerts: alertsResult.total },
      });
      setOrders(ordersResult.items);
      setAlerts(alertsResult.items.slice(0, 4));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tải được dữ liệu Dashboard");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const metrics: Metric[] = [
    { label: "Đơn đang xử lý", value: stats ? String(stats.inProgressOrders) : "—", detail: loading ? "Đang tải..." : "Trạng thái hiện tại toàn hệ thống", icon: ClipboardList, tone: "yellow" },
    { label: "Đơn đã giao", value: stats ? String(stats.deliveredOrders) : "—", detail: loading ? "Đang tải..." : "Đơn tạo trong 30 ngày gần đây, hiện đã giao", icon: PackageCheck, tone: "green" },
    { label: "Tài khoản hoạt động", value: stats?.system?.activeUsers !== undefined ? String(stats.system.activeUsers) : "—", detail: loading ? "Đang tải..." : "Tài khoản có trạng thái active", icon: Users, tone: "blue" },
    { label: "Cảnh báo cần xử lý", value: stats?.system?.openAlerts !== undefined ? String(stats.system.openAlerts) : "—", detail: loading ? "Đang tải..." : "Cảnh báo đang mở", icon: AlertTriangle, tone: "red" },
  ];

  return (
    <DesktopHome {...props} navItems={ADMIN_NAV} metrics={metrics}>
      {error ? <p role="alert" className="mb-5 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.85fr)]">
        <section className="rounded-dt border border-dt-border bg-dt-panel p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Đơn hàng gần đây</p>
              <p className="mt-1 text-[10px] text-dt-muted">Tổng hợp hoạt động mới nhất trên toàn hệ thống</p>
            </div>
            <Link href="/dashboard/admin/orders" className="flex items-center gap-1.5 rounded-md border border-dt-border px-3 py-2 text-[10px] text-dt-muted hover:text-dt-text">
              Xem tất cả <ArrowUpRight size={13} strokeWidth={1.8} />
            </Link>
          </div>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-left">
              <thead>
                <tr className="border-b border-dt-border text-[9px] uppercase tracking-[0.12em] text-dt-muted">
                  <th className="pb-3 font-medium">Mã đơn</th>
                  <th className="pb-3 font-medium">Người gửi</th>
                  <th className="pb-3 font-medium">Tuyến</th>
                  <th className="pb-3 font-medium">Trạng thái</th>
                  <th className="pb-3 text-right font-medium">Giờ</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-[12px] text-dt-muted">Đang tải đơn hàng...</td>
                  </tr>
                ) : orders.map((order) => {
                  const sender = relationValue(order.sender);
                  const pickup = relationValue(order.pickup_warehouse);
                  const delivery = relationValue(order.delivery_warehouse);
                  const status = relationValue(order.order_statuses);
                  return (
                  <tr key={order.id} className="border-b border-dt-border/70 last:border-0">
                    <td className="py-4 text-[11px] font-medium text-dt-yellow"><Link href={`/dashboard/admin/orders/${order.id}`} className="hover:underline">{order.tracking_code}</Link></td>
                    <td className="py-4 text-[11px] text-dt-text">{sender?.name ?? "—"}</td>
                    <td className="py-4 text-[11px] text-dt-muted">{pickup?.province ?? "—"} → {delivery?.province ?? "—"}</td>
                    <td className="py-4"><StatusPill tone={status?.code === "DELIVERED" ? "success" : status?.code === "DELIVERY_FAILED" || status?.code === "CANCELLED" ? "danger" : "warning"}>{statusLabel(status)}</StatusPill></td>
                    <td className="py-4 text-right text-[10px] text-dt-muted">{formatDateTime(order.created_at)}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!loading && orders.length === 0 ? <p className="mt-4 text-[12px] text-dt-muted">Chưa có đơn hàng trong dữ liệu.</p> : null}
        </section>

        <div className="space-y-6">
          <section className="rounded-dt border border-dt-border bg-dt-panel p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold">Toàn vẹn Blockchain</p>
                <p className="mt-1 text-[10px] text-dt-muted">Kiểm tra dữ liệu hành trình gần nhất</p>
              </div>
              <ShieldCheck className="text-dt-green" size={19} strokeWidth={1.8} />
            </div>
            <div className="mt-5 rounded-md border border-dt-border bg-dt-panel2 p-3">
              <p className="text-[11px] font-medium text-dt-muted">Chưa có API tổng hợp trạng thái Blockchain cho Dashboard.</p>
              <Link href="/dashboard/admin/audit-logs" className="mt-2 inline-flex items-center gap-1 text-[10px] text-dt-yellow hover:underline">Xem nhật ký thao tác <ArrowUpRight size={12} /></Link>
            </div>
          </section>
          <section className="rounded-dt border border-dt-border bg-dt-panel p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">Cần chú ý</p>
              <AlertTriangle className="text-dt-yellow" size={18} strokeWidth={1.8} />
            </div>
            <div className="mt-4 space-y-3">
              {loading ? <p className="text-[12px] text-dt-muted">Đang tải cảnh báo...</p> : alerts.map((alert) => {
                const order = relationValue(alert.orders);
                return <div key={alert.id} className="rounded-md border border-dt-yellow/20 bg-dt-yellow/5 p-3">
                  <p className="text-[11px] font-medium text-dt-yellow">{alert.title}</p>
                  <p className="mt-1 text-[10px] text-dt-muted">{alert.message}{order?.tracking_code ? ` · ${order.tracking_code}` : ""}</p>
                  <p className="mt-1 text-[10px] text-dt-muted">{formatDateTime(alert.detected_at)}</p>
                </div>;
              })}
              {!loading && alerts.length === 0 ? <p className="text-[12px] text-dt-muted">Không có cảnh báo đang mở.</p> : null}
            </div>
          </section>
        </div>
      </div>
    </DesktopHome>
  );
}

const DISPATCHER_ORDERS = [
  { code: "ORD-2026-00124", area: "Cầu Giấy → Đống Đa", driver: "Chưa phân công", tone: "danger" as const, status: "Cần xử lý" },
  { code: "ORD-2026-00123", area: "Thanh Khê → Hải Châu", driver: "Trần Minh Đức", tone: "success" as const, status: "Đang giao" },
  { code: "ORD-2026-00122", area: "Lê Chân → Hồng Bàng", driver: "Phạm Quốc Huy", tone: "warning" as const, status: "Đã lấy hàng" },
];

/** Trang chủ điều phối viên. */
function DispatcherHome(props: RoleDashboardProps): React.JSX.Element {
  const metrics: Metric[] = [
    { label: "Đơn trong ca", value: "18", detail: "6 đơn mới trong 30 phút", icon: ClipboardList, tone: "yellow" },
    { label: "Chờ phân công", value: "12", detail: "3 đơn ưu tiên cao", icon: Clock3, tone: "red" },
    { label: "Tài xế đang hoạt động", value: "85", detail: "72 tài xế đang trên tuyến", icon: Truck, tone: "green" },
    { label: "Cảnh báo tuyến", value: "06", detail: "2 tuyến đang ùn tắc", icon: AlertTriangle, tone: "blue" },
  ];

  return (
    <DesktopHome {...props} navItems={DISPATCHER_NAV} metrics={metrics}>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.85fr)]">
        <section className="overflow-hidden rounded-dt border border-dt-border bg-dt-panel">
          <div className="flex flex-wrap items-start justify-between gap-3 p-5 pb-4">
            <div>
              <p className="text-sm font-semibold">Bản đồ điều phối</p>
              <p className="mt-1 text-[10px] text-dt-muted">Vị trí mô phỏng của tài xế và đơn hàng trong khu vực</p>
            </div>
            <div className="flex items-center gap-3 text-[10px] text-dt-muted">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-dt-green" /> Tài xế</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-dt-yellow" /> Đơn hàng</span>
            </div>
          </div>
          <div className="relative mx-5 mb-5 min-h-[330px] overflow-hidden rounded-md border border-dt-border bg-[#17191e] bg-[linear-gradient(rgba(255,255,255,0.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.035)_1px,transparent_1px)] bg-[size:44px_44px]">
            <div className="absolute left-[13%] top-[22%] h-px w-[62%] rotate-[18deg] bg-dt-yellow/25" />
            <div className="absolute left-[21%] top-[67%] h-px w-[70%] -rotate-[12deg] bg-dt-green/25" />
            <div className="absolute left-[54%] top-[8%] h-[85%] w-px rotate-[13deg] bg-white/10" />
            <div className="absolute left-[18%] top-[25%] flex h-7 w-7 items-center justify-center rounded-full border border-dt-green/40 bg-dt-green/15 text-dt-green"><Truck size={14} /></div>
            <div className="absolute left-[68%] top-[34%] flex h-7 w-7 items-center justify-center rounded-full border border-dt-green/40 bg-dt-green/15 text-dt-green"><Truck size={14} /></div>
            <div className="absolute left-[42%] top-[57%] flex h-7 w-7 items-center justify-center rounded-full border border-dt-yellow/40 bg-dt-yellow/15 text-dt-yellow"><MapPin size={14} /></div>
            <div className="absolute left-[78%] top-[70%] flex h-7 w-7 items-center justify-center rounded-full border border-dt-yellow/40 bg-dt-yellow/15 text-dt-yellow"><MapPin size={14} /></div>
            <div className="absolute bottom-4 left-4 rounded-md border border-dt-border bg-dt-bg/90 px-3 py-2 text-[10px] text-dt-muted">
              <span className="text-dt-text">Hôm nay, 09:45</span> · Cập nhật trực tiếp
            </div>
            <div className="absolute right-4 top-4 rounded-md border border-dt-border bg-dt-bg/90 px-3 py-2 text-[10px] text-dt-muted">Hà Nội · 42 đơn</div>
          </div>
        </section>

        <section className="rounded-dt border border-dt-border bg-dt-panel p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Hàng đợi cần xử lý</p>
              <p className="mt-1 text-[10px] text-dt-muted">Ưu tiên những đơn chưa có tài xế</p>
            </div>
            <span className="rounded-full bg-dt-red/10 px-2 py-1 text-[10px] text-red-300">12 đơn</span>
          </div>
          <div className="mt-5 space-y-3">
            {DISPATCHER_ORDERS.map((order) => (
              <div key={order.code} className="rounded-md border border-dt-border bg-dt-panel2 p-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-[11px] font-medium text-dt-yellow">{order.code}</p>
                  <StatusPill tone={order.tone}>{order.status}</StatusPill>
                </div>
                <p className="mt-2 flex items-center gap-1.5 text-[10px] text-dt-muted"><MapPin size={12} />{order.area}</p>
                <p className="mt-2 flex items-center gap-1.5 text-[10px] text-dt-muted"><Truck size={12} />{order.driver}</p>
              </div>
            ))}
          </div>
          <button type="button" className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-md border border-dt-border py-2.5 text-[10px] text-dt-muted hover:text-dt-text">
            Mở toàn bộ hàng đợi <ChevronRight size={13} />
          </button>
        </section>
      </div>

      <section className="mt-6 rounded-dt border border-dt-border bg-dt-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">Trạng thái giao nhận trong ca</p>
            <p className="mt-1 text-[10px] text-dt-muted">Theo dõi tiến độ để xử lý sớm các điểm nghẽn</p>
          </div>
          <button type="button" className="flex items-center gap-1 text-[10px] text-dt-yellow">Xem báo cáo <ArrowUpRight size={13} /></button>
        </div>
        <div className="mt-5 grid gap-3 md:grid-cols-3">
          {DISPATCHER_ORDERS.map((order) => (
            <div key={order.code} className="flex items-center justify-between gap-3 rounded-md border border-dt-border bg-dt-panel2 p-3">
              <div className="min-w-0"><p className="truncate text-[11px] font-medium">{order.code}</p><p className="mt-1 text-[10px] text-dt-muted">{order.area}</p></div>
              <StatusPill tone={order.tone}>{order.status}</StatusPill>
            </div>
          ))}
        </div>
      </section>
    </DesktopHome>
  );
}

/** Trang home theo role, trong do CUSTOMER dung dashboard chung cho luong gui/nhan. */
export function RoleDashboard({ roleCode, heading, subtitle, description }: RoleDashboardProps): React.JSX.Element {
  return (
    <AuthGuard allowedRole={roleCode}>
      {roleCode === RoleCode.ADMIN ? <AdminHome roleCode={roleCode} heading={heading} subtitle={subtitle} description={description} /> : null}
      {roleCode === RoleCode.DISPATCHER ? <DispatcherHome roleCode={roleCode} heading={heading} subtitle={subtitle} description={description} /> : null}
      {roleCode === RoleCode.DELIVERY_STAFF ? <DeliveryHomePage /> : null}
      {roleCode === RoleCode.CUSTOMER ? <CustomerHome /> : null}
    </AuthGuard>
  );
}
