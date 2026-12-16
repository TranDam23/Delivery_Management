// Chân trang công khai.

import Link from "next/link";
import { ArrowUp, PackageCheck, ShieldCheck } from "lucide-react";

const COLUMNS: Array<{ title: string; links: Array<{ href: string; label: string }> }> = [
  {
    title: "Dịch vụ",
    links: [
      { href: "/gui-hang", label: "Gửi hàng không cần tài khoản" },
      { href: "/tra-cuu", label: "Tra cứu vận đơn" },
      { href: "/tra-lai-ma", label: "Tra lại mã vận đơn" },
    ],
  },
  {
    title: "Tìm hiểu",
    links: [
      { href: "/tinh-nang", label: "Tính năng" },
      { href: "/cach-hoat-dong", label: "Cách hoạt động" },
      { href: "/blockchain", label: "Xác minh bằng Blockchain" },
    ],
  },
  {
    title: "Tài khoản",
    links: [
      { href: "/login", label: "Đăng nhập" },
      { href: "/register", label: "Đăng ký" },
      { href: "/forgot-password", label: "Quên mật khẩu" },
    ],
  },
  {
    title: "Chính sách",
    links: [
      { href: "/terms", label: "Điều khoản sử dụng" },
      { href: "/privacy", label: "Chính sách bảo mật" },
    ],
  },
];

/** Chân trang công khai: thương hiệu, liên kết tới các trang có thật và ghi chú về dự án. */
export function PublicFooter(): React.JSX.Element {
  return (
    <footer className="relative border-t border-dt-border bg-dt-side">
      <div className="dt-shimmer-line absolute inset-x-0 top-0 h-px" />
      <div className="mx-auto grid max-w-[1240px] gap-10 px-5 py-12 md:px-8 lg:grid-cols-[1.2fr_2fr]">
        <div>
          <Link href="/" className="inline-flex items-center gap-3" aria-label="DeliverTrust - Trang chủ">
            <span className="flex h-10 w-10 items-center justify-center rounded-md bg-dt-yellow text-sm font-black text-dt-bg">DT</span>
            <span>
              <span className="block text-base font-semibold tracking-tight">DeliverTrust</span>
              <span className="block text-[9px] uppercase tracking-[0.18em] text-dt-muted">Deliver. Track. Verify.</span>
            </span>
          </Link>
          <p className="mt-4 max-w-sm text-xs leading-6 text-dt-muted">Hệ thống quản lý và xác thực quy trình giao nhận hàng hóa: theo dõi từng chặng và đối chiếu các mốc quan trọng bằng Blockchain.</p>
          <ul className="mt-4 space-y-2 text-[11px] text-dt-muted">
            <li className="flex items-center gap-2"><PackageCheck size={14} className="text-dt-green" /> Mỗi đơn một mã vận đơn và mã QR</li>
            <li className="flex items-center gap-2"><ShieldCheck size={14} className="text-dt-yellow" /> Đối chiếu trên mạng thử nghiệm Polygon Amoy</li>
          </ul>
        </div>
        <nav className="grid grid-cols-2 gap-8 sm:grid-cols-4" aria-label="Liên kết cuối trang">
          {COLUMNS.map((column) => (
            <div key={column.title}>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-dt-yellow">{column.title}</p>
              <ul className="mt-4 space-y-3">
                {column.links.map((link) => (
                  <li key={link.href}><Link href={link.href} className="dt-underline text-xs text-dt-muted transition-colors hover:text-dt-text">{link.label}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="border-t border-dt-border">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-3 px-5 py-5 text-[10px] text-dt-muted sm:flex-row sm:items-center sm:justify-between md:px-8">
          <p>© 2026 DeliverTrust · Sản phẩm của khóa luận tốt nghiệp.</p>
          <a href="#" className="inline-flex items-center gap-1 transition-colors hover:text-dt-yellow">Lên đầu trang <ArrowUp size={12} /></a>
        </div>
      </div>
    </footer>
  );
}
