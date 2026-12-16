// Khung HTML gốc của toàn ứng dụng.

import type { Metadata } from "next";
import { AuthSessionProvider } from "@/components/auth/auth-session-provider";
import { PublicNavigation } from "@/components/layout/public-navigation";
import { SiteFooter } from "@/components/layout/site-footer";
import "./globals.css";

/** Tiêu đề và mô tả trang. */
export const metadata: Metadata = {
  title: "DeliverTrust | Giao nhận minh bạch",
  description:
    "He thong quan ly va xac thuc quy trinh giao nhan hang hoa ung dung Blockchain",
};

/** Khung HTML gốc của toàn ứng dụng. */
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return (
    <html lang="vi">
      <body className="antialiased"><AuthSessionProvider><PublicNavigation />{children}<SiteFooter /></AuthSessionProvider></body>
    </html>
  );
}
