// Hiển thị dự đoán rủi ro giao trễ.

"use client";

import Link from "next/link";
import { AlertTriangle, ArrowUpRight, BellRing, Clock3, Lightbulb, RefreshCw, Siren, Sparkles, Truck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { apiFetch } from "@/lib/api-client";
import { escalationBadgeText, type EscalationBadge } from "@/lib/dispatch-escalations";
import { formatDateTime, statusClass } from "@/lib/order-ui";
import type { AiStatus, RiskReport } from "@/lib/ai/delivery-risk";
import type { LastMileState, RiskLevel } from "@/lib/ai/delivery-risk-rules";

type ReportResponse = RiskReport & { cached?: boolean };
type Filter = "all" | RiskLevel;

const LEVEL_LABEL: Record<RiskLevel, string> = { high: "Nguy cơ cao", medium: "Nguy cơ trung bình", low: "Nguy cơ thấp" };
const LEVEL_CLASS: Record<RiskLevel, string> = {
  high: "border-dt-red/40 bg-dt-red/10 text-red-300",
  medium: "border-dt-yellow/40 bg-dt-yellow/10 text-dt-yellow",
  low: "border-dt-green/40 bg-dt-green/10 text-dt-green",
};
const LAST_MILE_LABEL: Record<LastMileState, string> = {
  none: "Chưa có chặng giao cuối",
  unassigned: "Chưa phân công shipper",
  assigned: "Đã phân công, chưa giao",
  in_progress: "Đang giao",
  failed: "Giao thất bại",
  completed: "Đã giao xong",
};

const STATUS_NOTE: Record<Exclude<AiStatus, "ok">, string> = {
  not_configured: "Chưa cấu hình khóa Gemini nên đang hiển thị đánh giá theo quy tắc. Sau khi thêm GEMINI_API_KEY, AI sẽ giải thích và đề xuất chi tiết hơn.",
  unavailable: "Không kết nối được Gemini lúc này nên đang hiển thị đánh giá theo quy tắc. Bấm Phân tích lại để thử lần nữa.",
  rate_limited: "Bạn đã phân tích lại quá nhiều lần trong thời gian ngắn nên đang hiển thị đánh giá theo quy tắc. Vui lòng thử lại sau vài phút.",
};

/** Chuỗi thời gian dự kiến. */
function etaText(hoursToEta: number | null): string {
  if (hoursToEta === null) return "Chưa có hạn giao";
  if (hoursToEta < 0) return `Trễ ${formatDuration(Math.abs(hoursToEta))}`;
  return `Còn ${formatDuration(hoursToEta)}`;
}

/** Định dạng khoảng thời gian. */
function formatDuration(hours: number): string {
  if (hours < 1) return "dưới 1 giờ";
  if (hours < 48) return `${Math.floor(hours)} giờ`;
  return `${Math.floor(hours / 24)} ngày`;
}

/** Ô hiển thị một chỉ số. */
function Metric({ label, value, tone, onClick, active }: { label: string; value: number; tone: "red" | "yellow" | "green" | "default"; onClick: () => void; active: boolean }): React.JSX.Element {
  const color = tone === "red" ? "text-red-300" : tone === "yellow" ? "text-dt-yellow" : tone === "green" ? "text-dt-green" : "text-dt-text";
  return <button type="button" onClick={onClick} aria-pressed={active} className={`rounded-dt border bg-dt-panel p-4 text-left transition hover:border-dt-muted ${active ? "border-dt-yellow" : "border-dt-border"}`}>
    <p className="text-xs text-dt-muted">{label}</p>
    <p className={`mt-3 text-2xl font-semibold tracking-tight ${color}`}>{value}</p>
  </button>;
}

/**
 * Gợi ý AI cho điều phối: dự đoán nguy cơ giao trễ, tiến độ chặng giao cuối và thứ tự nên xử lý.
 * Trang chỉ đọc; không có thao tác nào làm đổi đơn hay phân công.
 */
export function AiDeliveryInsights({ orderBasePath, canWarn = false, escalationPath }: { orderBasePath: string; canWarn?: boolean; escalationPath: string }): React.JSX.Element {
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const requestRef = useRef(0);
  // Số lần đã cảnh báo điều phối viên của từng đơn đang hiển thị.
  const [badges, setBadges] = useState<Record<string, EscalationBadge>>({});
  const [warningLimit, setWarningLimit] = useState(3);
  const [warningId, setWarningId] = useState<string | null>(null);
  const [warnNotice, setWarnNotice] = useState<string | null>(null);
  const [warnError, setWarnError] = useState<string | null>(null);

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async (refresh: boolean) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError(null);
    try {
      const result = await apiFetch<ReportResponse>(`/api/ai/delivery-risk${refresh ? "?refresh=1" : ""}`);
      if (requestId === requestRef.current) setReport(result);
    } catch (caught) {
      if (requestId === requestRef.current) setError(caught instanceof Error ? caught.message : "Không tải được gợi ý.");
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, []);
  useEffect(() => { void load(false); }, [load]);

  /** Tải nhãn cảnh báo. */
  const loadBadges = useCallback(async (orderIds: string[]) => {
    if (orderIds.length === 0) { setBadges({}); return; }
    try {
      const result = await apiFetch<{ badges: Record<string, EscalationBadge>; limit: number }>(`/api/dispatch-escalations?orderIds=${orderIds.slice(0, 100).join(",")}`);
      setBadges(result.badges);
      setWarningLimit(result.limit);
    } catch (caught) {
      setWarnError(caught instanceof Error ? caught.message : "Không tải được số lần cảnh báo.");
    }
  }, []);
  useEffect(() => { void loadBadges((report?.items ?? []).map((item) => item.orderId)); }, [report, loadBadges]);

  /** Gửi cảnh báo cho điều phối viên về một đơn. */
  async function warn(orderId: string, trackingCode: string): Promise<void> {
    const current = badges[orderId]?.warnCount ?? 0;
    const note = window.prompt(`Gửi cảnh báo lần ${current + 1} cho điều phối viên về đơn ${trackingCode}. Ghi chú (không bắt buộc):`, "");
    if (note === null) return;
    setWarningId(orderId);
    setWarnError(null);
    setWarnNotice(null);
    try {
      const result = await apiFetch<{ warnCount: number; limit: number; status: string; dispatchers: number }>("/api/dispatch-escalations", { method: "POST", body: JSON.stringify({ orderId, note: note.trim() || undefined }) });
      setWarnNotice(result.status === "red"
        ? `Đơn ${trackingCode} đã bị cảnh báo ${result.warnCount} lần mà chưa giải quyết: chuyển thành CẢNH BÁO ĐỎ, xem ở menu Cảnh báo đỏ.`
        : `Đã cảnh báo điều phối viên về đơn ${trackingCode} (lần ${result.warnCount}/${result.limit}).${result.dispatchers === 0 ? " Đơn chưa có điều phối viên phụ trách nên thông báo được gửi cho Admin." : ""}`);
      await loadBadges((report?.items ?? []).map((item) => item.orderId));
    } catch (caught) {
      setWarnError(caught instanceof Error ? caught.message : "Không gửi được cảnh báo.");
    } finally {
      setWarningId(null);
    }
  }

  /** Danh sách mục. */
  const items = (report?.items ?? []).filter((item) => filter === "all" || item.riskLevel === filter);

  return <div className="mx-auto max-w-[1100px] px-5 py-6 md:px-8 md:py-8">
    <PageHeader
      heading="Gợi ý AI cho điều phối"
      subtitle="Dự đoán nguy cơ giao trễ và đề xuất thứ tự xử lý. Đây chỉ là gợi ý, hệ thống không tự đổi đơn hay phân công."
      action={<Button variant="secondary" onClick={() => void load(true)} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : undefined} /> Phân tích lại</Button>}
    />

    {error ? <p role="alert" className="mt-4 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
    {warnError ? <p role="alert" className="mt-4 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{warnError}</p> : null}
    {warnNotice ? <p role="status" className="mt-4 rounded-dt border border-dt-green/30 bg-dt-green/10 px-4 py-3 text-[12px] text-dt-green">{warnNotice}</p> : null}

    {report && report.aiStatus !== "ok" ? <div className="mt-4 flex items-start gap-3 rounded-dt border border-dt-yellow/30 bg-dt-yellow/5 px-4 py-3 text-[12px] text-dt-muted">
      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-dt-yellow" />
      <p>{STATUS_NOTE[report.aiStatus]}</p>
    </div> : null}

    {report?.summary ? <Card className="mt-4 border-dt-yellow/30 bg-dt-yellow/5">
      <div className="flex items-center gap-2"><Sparkles size={16} className="text-dt-yellow" /><CardLabel>Tóm tắt từ AI</CardLabel></div>
      <p className="text-[13px] leading-6">{report.summary}</p>
      <p className="text-[10px] text-dt-muted">Phân tích lúc {formatDateTime(report.generatedAt)}{report.aiModel ? ` · Mô hình ${report.aiModel}` : ""}{report.cached ? " · Kết quả lưu tạm 5 phút" : ""}</p>
    </Card> : null}

    {loading && !report ? <p className="mt-6 text-[12px] text-dt-muted">Đang phân tích các đơn đang vận chuyển...</p> : null}

    {report ? <>
      <section className="mt-4 grid gap-3 sm:grid-cols-4" aria-label="Tổng quan nguy cơ">
        <Metric label={`Tất cả (${report.totals.scanned} đơn đang vận chuyển)`} value={report.totals.scanned} tone="default" active={filter === "all"} onClick={() => setFilter("all")} />
        <Metric label="Nguy cơ cao" value={report.totals.high} tone="red" active={filter === "high"} onClick={() => setFilter("high")} />
        <Metric label="Nguy cơ trung bình" value={report.totals.medium} tone="yellow" active={filter === "medium"} onClick={() => setFilter("medium")} />
        <Metric label="Nguy cơ thấp" value={report.totals.low} tone="green" active={filter === "low"} onClick={() => setFilter("low")} />
      </section>

      <div className="mt-5 space-y-3">
        {!loading && items.length === 0 ? <Card><p className="text-[12px] text-dt-muted">{report.totals.scanned === 0 ? "Hiện không có đơn nào đang vận chuyển trong phạm vi của bạn." : "Không có đơn nào ở mức này."}</p></Card> : null}
        {items.map((item, index) => <Card key={item.orderId} className={badges[item.orderId]?.status === "red" ? "border-dt-red/60 bg-dt-red/10" : undefined}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-dt-panel2 text-[12px] font-semibold text-dt-muted">{item.priorityRank ?? index + 1}</span>
              <div>
                <Link href={`${orderBasePath}/${item.orderId}`} className="inline-flex items-center gap-1 text-[14px] font-semibold text-dt-yellow hover:underline">{item.trackingCode}<ArrowUpRight size={13} /></Link>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-dt-muted">
                  <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-medium ${statusClass({ code: item.statusCode, name: item.statusName })}`}>{item.statusName}</span>
                  <span className="inline-flex items-center gap-1"><Clock3 size={12} /> {etaText(item.hoursToEta)}{item.etaAt ? ` · hạn ${formatDateTime(item.etaAt)}` : ""}</span>
                </div>
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className={`inline-flex items-center rounded-full border px-[10px] py-[3px] text-[11px] font-medium ${LEVEL_CLASS[item.riskLevel]}`}>{LEVEL_LABEL[item.riskLevel]} · {item.riskPercent}%</span>
              <span className="inline-flex items-center gap-1 text-[10px] text-dt-muted">{item.source === "ai" ? <><Sparkles size={11} className="text-dt-yellow" /> Đánh giá bởi AI</> : "Đánh giá theo quy tắc"}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-dt-panel2 px-3 py-2 text-[11px] text-dt-muted">
            <span className="inline-flex items-center gap-1"><Truck size={12} /> Chặng giao cuối: <strong className="font-medium text-dt-text">{LAST_MILE_LABEL[item.lastMile.state]}</strong></span>
            {item.lastMile.attempts > 0 ? <span>Đã thất bại {item.lastMile.attempts} lần</span> : null}
            {item.legsTotal > 0 ? <span>Hoàn thành {item.legsDone}/{item.legsTotal} chặng</span> : null}
            {item.hoursSinceUpdate >= 12 ? <span>Cập nhật gần nhất {Math.floor(item.hoursSinceUpdate)} giờ trước</span> : null}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-wide text-dt-muted">Vì sao có nguy cơ</p>
              <ul className="mt-2 space-y-1.5 text-[12px] leading-5">{item.reasons.map((reason) => <li key={reason} className="flex gap-2"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-dt-muted" />{reason}</li>)}</ul>
            </div>
            <div>
              <p className="inline-flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-dt-yellow"><Lightbulb size={12} /> Gợi ý cho điều phối</p>
              {item.actions.length > 0
                ? <ul className="mt-2 space-y-1.5 text-[12px] leading-5">{item.actions.map((action) => <li key={action} className="flex gap-2"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-dt-yellow" />{action}</li>)}</ul>
                : <p className="mt-2 text-[12px] text-dt-muted">Chưa cần can thiệp.</p>}
            </div>
          </div>

          {canWarn || badges[item.orderId] ? <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dt-border pt-3">
            {badges[item.orderId]
              ? <span className={`inline-flex items-center gap-1 text-[12px] font-medium ${badges[item.orderId]!.status === "red" ? "text-red-300" : "text-dt-yellow"}`}>{badges[item.orderId]!.status === "red" ? <Siren size={14} /> : <BellRing size={14} />}{escalationBadgeText(badges[item.orderId]!, warningLimit)}</span>
              : <span className="text-[11px] text-dt-muted">Chưa cảnh báo lần nào.</span>}
            <div className="flex gap-2">
              {badges[item.orderId] ? <Link href={escalationPath} className="rounded-md border border-dt-border px-3 py-2 text-[12px] text-dt-muted hover:text-dt-text">{canWarn ? "Xem cảnh báo" : "Báo đã xử lý"}</Link> : null}
              {canWarn ? <Button variant="secondary" disabled={warningId !== null} onClick={() => void warn(item.orderId, item.trackingCode)}><BellRing size={14} /> {warningId === item.orderId ? "Đang gửi..." : "Cảnh báo điều phối viên"}</Button> : null}
            </div>
          </div> : null}
        </Card>)}
      </div>
      {report.totals.scanned > report.items.length && filter === "all" ? <p className="mt-3 text-[11px] text-dt-muted">Hiển thị {report.items.length} đơn cần chú ý nhất trong {report.totals.scanned} đơn đang vận chuyển.</p> : null}
    </> : null}
  </div>;
}
