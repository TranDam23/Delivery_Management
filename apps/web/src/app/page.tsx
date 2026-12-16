// Trang chủ công khai.

import {
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  Lock,
  Route,
  Search,
  ShieldCheck,
  Truck,
} from "lucide-react";
import Link from "next/link";
import { ScrollReveal } from "@/components/layout/scroll-reveal";
import { PublicTrackingForm } from "@/components/orders/public-tracking-form";

/** Danh sách tính năng giới thiệu. */
const FEATURES = [
  {
    icon: Route,
    title: "Theo dõi từng chặng",
    description: "Cập nhật rõ ràng từ lúc tạo đơn, lấy hàng, trung chuyển đến khi giao thành công.",
  },
  {
    icon: ShieldCheck,
    title: "Xác minh bằng Blockchain",
    description: "Một số mốc giao nhận được ghi nhận để hỗ trợ đối chiếu với dữ liệu Blockchain.",
  },
  {
    icon: Lock,
    title: "Bảo mật thông tin",
    description: "Thông tin người gửi, người nhận và đơn hàng chỉ được hiển thị đúng phạm vi.",
  },
];

/** Trang chủ công khai. */
export default function HomePage(): React.JSX.Element {
  return (
    <main className="min-h-screen overflow-hidden bg-dt-bg text-dt-text">
      <section id="gioi-thieu" className="relative">
        <div className="pointer-events-none absolute dt-float -left-32 top-24 h-72 w-72 rounded-full bg-dt-yellow/10 blur-3xl" />
        <div className="pointer-events-none absolute dt-float right-0 top-0 h-96 w-96 rounded-full [animation-delay:-4s] bg-amber-200/5 blur-3xl" />
        <div className="relative mx-auto grid max-w-[1240px] gap-12 px-5 pb-16 pt-14 md:px-8 md:pb-24 md:pt-20 lg:grid-cols-[1.05fr_0.95fr] lg:items-center">
          <div className="dt-fade-up">
            <p className="inline-flex items-center gap-2 rounded-full border border-dt-yellow/30 bg-dt-yellow/5 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-dt-yellow">
              <span className="dt-pulse h-1.5 w-1.5 rounded-full bg-dt-green" /> Nền tảng giao nhận minh bạch
            </p>
            <h1 className="mt-6 max-w-2xl text-4xl font-semibold leading-[1.08] tracking-tight md:text-6xl">
              Gửi hàng dễ dàng.
              <span className="block text-dt-yellow">Theo dõi rõ ràng.</span>
              An tâm từng chặng.
            </h1>
            <p className="mt-6 max-w-xl text-sm leading-7 text-dt-muted md:text-base">
              DeliverTrust kết nối người gửi, người nhận và đội ngũ giao nhận trong một hành trình có thể theo dõi, xác minh và tin cậy.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/login" className="inline-flex items-center gap-2 rounded-md bg-dt-yellow px-5 py-3 text-xs font-semibold text-dt-bg transition hover:brightness-110">
                Bắt đầu sử dụng <ArrowRight size={15} />
              </Link>
              <Link href="/register" className="inline-flex items-center rounded-md border border-dt-border px-5 py-3 text-xs text-dt-muted transition hover:border-dt-yellow/50 hover:text-dt-text">
                Đăng ký
              </Link>
              <Link href="/gui-hang" className="inline-flex items-center gap-2 rounded-md border border-dt-yellow px-5 py-3 text-xs font-semibold text-dt-yellow transition hover:bg-dt-yellow/10">Gửi hàng không cần tài khoản</Link>
              <a href="#tinh-nang" className="inline-flex items-center gap-2 rounded-md border border-dt-border px-5 py-3 text-xs text-dt-muted transition hover:border-dt-yellow/50 hover:text-dt-text">
                Khám phá tính năng <ChevronRight size={15} />
              </a>
            </div>
            <div className="mt-9 flex flex-wrap gap-x-6 gap-y-3 text-[10px] text-dt-muted">
              <span className="flex items-center gap-2"><CheckCircle2 size={14} className="text-dt-green" />Theo dõi các mốc giao nhận</span>
              <span className="flex items-center gap-2"><CheckCircle2 size={14} className="text-dt-green" />Xác minh hành trình</span>
            </div>
          </div>

          <div className="dt-fade-up relative mx-auto w-full max-w-[500px] [animation-delay:150ms]">
            <div className="absolute -inset-3 rounded-[14px] border border-dt-yellow/10" />
            <section id="tra-cuu" className="relative scroll-mt-36 rounded-dt border border-dt-border bg-dt-panel p-5 shadow-2xl shadow-black/20 md:p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-dt-yellow">Hành trình của bạn</p>
                  <h2 className="mt-2 text-lg font-semibold">Tra cứu vận đơn</h2>
                  <p className="mt-1 text-[10px] text-dt-muted">Theo dõi trạng thái đơn hàng minh bạch</p>
                </div>
                <span className="flex h-9 w-9 items-center justify-center rounded-md bg-dt-yellow/10 text-dt-yellow"><Search size={18} /></span>
              </div>
              <PublicTrackingForm />
              <p className="mt-3 text-[10px] leading-5 text-dt-muted">Không cần đăng nhập để xem trạng thái và các mốc giao nhận công khai. Bạn cũng có thể quét mã QR trên phiếu vận đơn để mở trang tra cứu.</p>
              <Link href="/login" className="mt-4 flex items-center justify-center gap-2 rounded-md border border-dt-border py-2.5 text-[10px] text-dt-muted transition hover:border-dt-yellow/50 hover:text-dt-text">Đăng nhập để quản lý đơn hàng <ArrowRight size={13} /></Link>
              <Link href="/tra-lai-ma" className="mt-3 block text-center text-[11px] text-dt-yellow underline">Quên mã vận đơn? Xác thực email để tra lại</Link>
            </section>
          </div>
        </div>
      </section>

      <section id="tinh-nang" className="scroll-mt-36 border-y border-dt-border bg-dt-panel/40">
        <div className="mx-auto max-w-[1240px] px-5 py-14 md:px-8 md:py-16">
          <div id="cach-hoat-dong" className="max-w-xl scroll-mt-36"><p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-dt-yellow">Một nền tảng cho mọi vai trò</p><h2 className="mt-3 text-2xl font-semibold tracking-tight md:text-3xl">Mọi cập nhật đều rõ ràng ngay từ đầu.</h2><p className="mt-3 text-sm leading-6 text-dt-muted">Khách vãng lai có thể tìm hiểu và theo dõi hành trình; tài khoản đã đăng nhập sẽ được đưa đến đúng không gian làm việc theo quyền.</p></div>
          <div className="mt-9 grid gap-4 md:grid-cols-3">
            {FEATURES.map((feature, index) => { const Icon = feature.icon; return <ScrollReveal key={feature.title} delay={index * 120} className="h-full"><article className="dt-lift h-full rounded-dt border border-dt-border bg-dt-panel p-5"><span className="flex h-9 w-9 items-center justify-center rounded-md bg-dt-yellow/10 text-dt-yellow"><Icon size={18} /></span><h3 className="mt-5 text-sm font-semibold">{feature.title}</h3><p className="mt-2 text-xs leading-5 text-dt-muted">{feature.description}</p></article></ScrollReveal>; })}
          </div>
        </div>
      </section>

      <section id="minh-bach" className="mx-auto grid max-w-[1240px] scroll-mt-36 gap-8 px-5 py-14 md:px-8 md:py-20 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
        <div><div className="flex h-11 w-11 items-center justify-center rounded-md bg-dt-yellow text-dt-bg"><FileCheck2 size={21} /></div><h2 className="mt-5 text-2xl font-semibold tracking-tight md:text-3xl">Đối chiếu được các mốc giao nhận.</h2><p className="mt-4 text-sm leading-6 text-dt-muted">Một số sự kiện có thể được đối chiếu với bản ghi Blockchain để phát hiện dữ liệu không khớp. Đây là lớp kiểm tra bổ sung, không thay thế xác nhận giao nhận thực tế.</p><Link href="/tra-cuu" className="mt-6 inline-flex items-center gap-2 text-xs font-medium text-dt-yellow hover:text-amber-200">Tra cứu vận đơn <ArrowRight size={14} /></Link></div>
        <ScrollReveal><div className="grid gap-3 sm:grid-cols-2"><div className="dt-lift rounded-dt border border-dt-border bg-dt-panel p-5 sm:col-span-2"><div className="flex items-center gap-3"><ShieldCheck className="text-dt-green" size={20} /><p className="text-sm font-semibold">Lịch sử có thể đối chiếu</p></div><p className="mt-3 text-xs leading-5 text-dt-muted">Mã vận đơn và các mốc sự kiện được ghi nhận để hỗ trợ việc đối chiếu hành trình.</p></div><div className="dt-lift rounded-dt border border-dt-border bg-dt-panel p-5"><Truck className="text-dt-yellow" size={19} /><p className="mt-4 text-sm font-semibold">Theo dõi hành trình</p><p className="mt-2 text-xs leading-5 text-dt-muted">Xem các trạng thái giao nhận được ghi nhận cho vận đơn.</p></div><div className="dt-lift rounded-dt border border-dt-border bg-dt-panel p-5"><Lock className="text-sky-300" size={19} /><p className="mt-4 text-sm font-semibold">Riêng tư theo quyền</p><p className="mt-2 text-xs leading-5 text-dt-muted">Trang tra cứu công khai không hiển thị thông tin liên hệ hoặc địa chỉ chi tiết.</p></div></div></ScrollReveal>
      </section>

    </main>
  );
}
