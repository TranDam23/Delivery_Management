"use client";

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { SelectField, TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { ExportMenu } from "@/components/ui/export-menu";
import { statsExportTables } from "@/lib/report-export";
import { formatVnd, statusLabel } from "@/lib/order-ui";

interface Bucket { key: string; created: number; delivered: number; failed: number; returned: number; late: number }
interface StatsResult {
  period: "day" | "month";
  totalOrders: number;
  inProgressOrders: number;
  deliveredOrders: number;
  failedOrders: number;
  returnedOrders: number;
  cancelledOrders: number;
  lateOrders: number;
  successRate: number;
  completionSuccessRate: number;
  deliveredEventsInPeriod: number;
  failedEventsInPeriod: number;
  returnedEventsInPeriod: number;
  eventSuccessRate: number;
  eventFailureRate: number;
  truncated: boolean;
  byStatus: Record<string, number>;
  series: Bucket[];
  system?: { activeUsers?: number; openAlerts?: number; codAwaitingReconciliation?: number };
}

function isoDate(date: Date): string {
  return new Date(date.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("vi-VN").format(value);
}

function formatBucketKey(key: string, period: "day" | "month"): string {
  const [year, month, day] = key.split("-").map(Number);
  return period === "day"
    ? `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`
    : `${String(month).padStart(2, "0")}/${year}`;
}

function Metric({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: "red" | "green" | "yellow" }): React.JSX.Element {
  const color = tone === "red" ? "text-red-300" : tone === "green" ? "text-dt-green" : tone === "yellow" ? "text-dt-yellow" : "text-dt-text";
  return <article className="rounded-dt border border-dt-border bg-dt-panel p-4">
    <p className="text-xs text-dt-muted">{label}</p>
    <p className={`mt-3 text-2xl font-semibold tracking-tight ${color}`}>{value}</p>
    {hint ? <p className="mt-1 text-[10px] text-dt-muted">{hint}</p> : null}
  </article>;
}

/** Thống kê đơn hàng theo vai trò, theo ngày hoặc theo tháng. */
export function StatsPanel({ heading = "Thống kê & báo cáo", subtitle = "Số liệu trong phạm vi đơn hàng bạn được xem." }: { heading?: string; subtitle?: string }): React.JSX.Element {
  const [period, setPeriod] = useState<"day" | "month">("day");
  const [from, setFrom] = useState(() => isoDate(new Date(Date.now() - 29 * 24 * 60 * 60 * 1000)));
  const [to, setTo] = useState(() => isoDate(new Date()));
  const [data, setData] = useState<StatsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestVersion = useRef(0);

  const load = useCallback(async () => {
    const version = requestVersion.current + 1;
    requestVersion.current = version;
    setLoading(true);
    setError(null);
    setData(null);
    if (from > to) {
      setError("Ngày bắt đầu không được sau ngày kết thúc.");
      setLoading(false);
      return;
    }
    try {
      const nextData = await apiFetch<StatsResult>(`/api/stats?period=${period}&from=${from}&to=${to}`);
      if (requestVersion.current === version) setData(nextData);
    } catch (caught) {
      if (requestVersion.current === version) setError(caught instanceof Error ? caught.message : "Không tải được thống kê");
    } finally {
      if (requestVersion.current === version) setLoading(false);
    }
  }, [period, from, to]);
  useEffect(() => { void load(); }, [load]);

  const max = Math.max(1, ...(data?.series ?? []).map((bucket) => bucket.created));

  return <div className="mx-auto max-w-[1440px] px-5 py-6 md:px-8 md:py-8">
    <PageHeader heading={heading} subtitle={subtitle} action={<div className="flex flex-wrap items-center gap-2"><ExportMenu fileName={`thong-ke-${period === "day" ? "ngay" : "thang"}`} heading={heading} subtitle={`Từ ${from} đến ${to} · Thống kê theo ${period === "day" ? "ngày" : "tháng"}`} disabled={loading || !data} getTables={async () => { if (!data) throw new Error("Chưa có dữ liệu để xuất."); return statsExportTables(data); }} /><Button variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : undefined} /> Làm mới</Button></div>} />
    <Card className="mt-5">
      <div className="grid gap-3 md:grid-cols-4">
        <SelectField label="Thống kê theo" value={period} onChange={(event) => {
          const next = event.target.value as "day" | "month";
          setPeriod(next);
          setFrom(isoDate(new Date(Date.now() - (next === "day" ? 29 : 365) * 24 * 60 * 60 * 1000)));
          setTo(isoDate(new Date()));
        }}>
          <option value="day">Ngày</option>
          <option value="month">Tháng</option>
        </SelectField>
        <TextField label="Từ ngày" type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
        <TextField label="Đến ngày" type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
      </div>
    </Card>
    <p className="mt-3 text-[11px] text-dt-muted">
      Các chỉ số đơn hàng và biểu đồ dùng đúng khoảng thời gian đã chọn. Tài khoản hoạt động, cảnh báo mở và COD chờ đối soát là số liệu hiện tại của toàn hệ thống.
    </p>
    {error ? <p role="alert" className="mt-4 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
    {data ? <>
      <section className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Chỉ số tổng quan">
        <Metric label="Tổng số đơn trong kỳ" value={formatNumber(data.totalOrders)} hint={`${formatNumber(data.inProgressOrders)} đang xử lý hiện tại trong phạm vi của bạn`} />
        <Metric label="Giao thành công (đơn tạo trong kỳ)" value={formatNumber(data.deliveredOrders)} tone="green" hint={`${data.successRate}% trên tổng đơn tạo trong kỳ · ${data.completionSuccessRate}% trên đơn đã có kết quả cuối`} />
        <Metric label="Kết quả phát sinh trong kỳ" value={`${formatNumber(data.deliveredEventsInPeriod)} / ${formatNumber(data.failedEventsInPeriod)} / ${formatNumber(data.returnedEventsInPeriod)}`} tone="yellow" hint={`${data.eventSuccessRate}% thành công · ${data.eventFailureRate}% thất bại; mỗi đơn tính một lần theo outcome sau cùng trong khoảng thời gian đã chọn`} />
        <Metric label="Đơn trễ hạn" value={formatNumber(data.lateOrders)} tone={data.lateOrders > 0 ? "red" : undefined} hint="Quá thời gian giao dự kiến, chưa hoàn tất" />
        {data.system?.activeUsers !== undefined ? <Metric label="Tài khoản hoạt động" value={formatNumber(data.system.activeUsers)} /> : null}
        {data.system?.openAlerts !== undefined ? <Metric label="Cảnh báo đang mở" value={formatNumber(data.system.openAlerts)} tone={data.system.openAlerts > 0 ? "red" : undefined} /> : null}
        {data.system?.codAwaitingReconciliation !== undefined ? <Metric label="COD chờ đối soát" value={formatVnd(data.system.codAwaitingReconciliation)} tone="yellow" /> : null}
      </section>
      {data.truncated ? <p className="mt-3 text-[11px] text-dt-yellow">Số liệu bị giới hạn ở mức tối đa; hãy thu hẹp khoảng thời gian.</p> : null}

      <Card className="mt-5">
        <CardLabel>{period === "day" ? "Đơn theo ngày tạo" : "Đơn theo tháng tạo"}</CardLabel>
        {loading ? <p className="mt-3 text-[12px] text-dt-muted">Đang cập nhật dữ liệu...</p> : null}
        {data.series.length === 0 ? <p className="mt-3 text-[12px] text-dt-muted">Không có dữ liệu đơn hàng trong khoảng thời gian này.</p> : null}
        {data.series.length > 0 ? <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-[11px]">
            <thead className="border-b border-dt-border text-[10px] uppercase tracking-wide text-dt-muted">
              <tr><th className="py-2 font-medium">{period === "day" ? "Ngày" : "Tháng"}</th><th className="py-2 font-medium">Đã tạo</th><th className="py-2 font-medium">Thành công</th><th className="py-2 font-medium">Thất bại</th><th className="py-2 font-medium">Hoàn</th><th className="py-2 font-medium">Trễ hạn</th><th className="w-1/3 py-2 font-medium" /></tr>
            </thead>
            <tbody>
              {data.series.map((bucket) => <tr key={bucket.key} className="border-b border-dt-border/70 last:border-0">
                <td className="py-2 text-dt-muted">{formatBucketKey(bucket.key, period)}</td>
                <td className="py-2">{formatNumber(bucket.created)}</td>
                <td className="py-2 text-dt-green">{formatNumber(bucket.delivered)}</td>
                <td className="py-2">{formatNumber(bucket.failed)}</td>
                <td className="py-2">{formatNumber(bucket.returned)}</td>
                <td className={`py-2 ${bucket.late > 0 ? "text-red-300" : ""}`}>{formatNumber(bucket.late)}</td>
                <td className="py-2"><div className="h-2 rounded bg-dt-panel2"><div className="h-2 rounded bg-dt-yellow" style={{ width: `${(bucket.created / max) * 100}%` }} /></div></td>
              </tr>)}
            </tbody>
          </table>
        </div> : null}
      </Card>

      <Card className="mt-5">
        <CardLabel>Phân bố theo trạng thái</CardLabel>
        {Object.keys(data.byStatus).length === 0
          ? <p className="mt-3 text-[12px] text-dt-muted">Không có trạng thái đơn hàng trong khoảng thời gian này.</p>
          : <ul className="mt-3 grid gap-2 text-[12px] sm:grid-cols-2 xl:grid-cols-4">
            {Object.entries(data.byStatus).sort((a, b) => b[1] - a[1]).map(([code, count]) => <li key={code} className="flex justify-between rounded-md bg-dt-panel2 px-3 py-2"><span className="text-dt-muted">{statusLabel({ code, name: code })}</span><span className="font-medium">{formatNumber(count)}</span></li>)}
          </ul>}
      </Card>
    </> : loading ? <p className="mt-5 text-[12px] text-dt-muted">Đang tải thống kê…</p> : !error ? <p className="mt-5 text-[12px] text-dt-muted">Chưa có dữ liệu thống kê.</p> : null}
  </div>;
}
