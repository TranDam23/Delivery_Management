// Chân trang chung.

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PublicFooter } from "@/components/layout/public-footer";

const PUBLIC_PATHS = ["/", "/login", "/register", "/forgot-password", "/reset-password", "/gui-hang", "/tra-lai-ma", "/tra-cuu", "/tinh-nang", "/cach-hoat-dong", "/blockchain", "/terms", "/privacy"];

/**
 * Chân trang cho mọi trang: trang công khai dùng chân trang đầy đủ, các trang làm việc sau khi đăng nhập dùng bản gọn
 * để không chiếm chỗ. Không in ra giấy (phiếu gửi hàng, hóa đơn, báo cáo).
 */
export function SiteFooter(): React.JSX.Element {
  const pathname = usePathname();
  const isPublic = PUBLIC_PATHS.includes(pathname) || pathname.startsWith("/tra-cuu/");

  if (isPublic) return <div className="print:hidden"><PublicFooter /></div>;

  // Màn hình shipper có thanh điều hướng cố định ở đáy nên chừa thêm khoảng trống để không bị che.
  const hasBottomBar = pathname.startsWith("/dashboard/delivery");
  return (
    <footer className={`border-t border-dt-border bg-dt-side text-[11px] text-dt-muted print:hidden ${hasBottomBar ? "pb-24" : ""}`}>
      <div className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between md:px-8">
        <p>© 2026 DeliverTrust · Deliver. Track. Verify.</p>
        <nav className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Liên kết cuối trang">
          <Link href="/tra-cuu" className="dt-underline hover:text-dt-text">Tra cứu vận đơn</Link>
          <Link href="/cach-hoat-dong" className="dt-underline hover:text-dt-text">Cách hoạt động</Link>
          <Link href="/terms" className="dt-underline hover:text-dt-text">Điều khoản</Link>
          <Link href="/privacy" className="dt-underline hover:text-dt-text">Bảo mật</Link>
        </nav>
      </div>
    </footer>
  );
}
