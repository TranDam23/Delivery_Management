import { ArrowRight } from "lucide-react";
import Link from "next/link";

/** Khung chung cho các trang giới thiệu công khai (Tính năng, Cách hoạt động, Blockchain). */
export function PublicInfoPage({
  eyebrow,
  title,
  intro,
  children,
}: {
  eyebrow: string;
  title: string;
  intro: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <main className="min-h-screen bg-dt-bg text-dt-text">
      <section className="border-b border-dt-border bg-dt-panel/40">
        <div className="mx-auto max-w-[1040px] px-5 py-12 md:px-8 md:py-16">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-dt-yellow">{eyebrow}</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight md:text-4xl">{title}</h1>
          <p className="mt-4 max-w-2xl text-sm leading-6 text-dt-muted">{intro}</p>
        </div>
      </section>
      <div className="mx-auto max-w-[1040px] space-y-12 px-5 py-12 md:px-8 md:py-14">{children}</div>
      <section className="border-t border-dt-border">
        <div className="mx-auto flex max-w-[1040px] flex-col gap-4 px-5 py-10 md:flex-row md:items-center md:justify-between md:px-8">
          <div>
            <p className="text-lg font-semibold">Sẵn sàng thử DeliverTrust?</p>
            <p className="mt-1 text-xs text-dt-muted">Gửi hàng không cần tài khoản hoặc tra cứu vận đơn bằng mã.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/gui-hang" className="inline-flex items-center gap-2 rounded-md bg-dt-yellow px-4 py-2.5 text-[12px] font-semibold text-dt-bg transition hover:brightness-110">Gửi hàng <ArrowRight size={14} /></Link>
            <Link href="/tra-cuu" className="inline-flex items-center gap-2 rounded-md border border-dt-border px-4 py-2.5 text-[12px] font-semibold text-dt-text transition hover:bg-dt-panel2">Tra cứu vận đơn</Link>
          </div>
        </div>
      </section>
      <footer className="border-t border-dt-border">
        <div className="mx-auto max-w-[1040px] px-5 py-6 text-[10px] text-dt-muted md:px-8">© 2026 DeliverTrust · Deliver. Track. Verify.</div>
      </footer>
    </main>
  );
}

export function InfoCard({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <article className="rounded-dt border border-dt-border bg-dt-panel p-5">
      <span className="flex h-9 w-9 items-center justify-center rounded-md bg-dt-yellow/10 text-dt-yellow">{icon}</span>
      <h3 className="mt-4 text-sm font-semibold">{title}</h3>
      <p className="mt-2 text-xs leading-5 text-dt-muted">{children}</p>
    </article>
  );
}

export function SectionTitle({ title, description }: { title: string; description?: string }): React.JSX.Element {
  return (
    <div className="mb-5 max-w-2xl">
      <h2 className="text-xl font-semibold tracking-tight md:text-2xl">{title}</h2>
      {description ? <p className="mt-2 text-sm leading-6 text-dt-muted">{description}</p> : null}
    </div>
  );
}
