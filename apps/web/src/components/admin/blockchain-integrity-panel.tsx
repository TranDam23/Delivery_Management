// Khung liệt kê sự kiện lệch mã băm.

"use client";

import { ArrowRight, CheckCircle2, ExternalLink, Search, ShieldAlert, ShieldCheck, Square } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { WarehouseOutboxBackfill } from "@/components/admin/blockchain-warehouse-backfill";
import { BlockchainLateAnchor } from "@/components/admin/blockchain-late-anchor";
import { BlockchainMissingHash } from "@/components/admin/blockchain-missing-hash";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { INCIDENT_STATUS_LABEL, type IncidentItem } from "@/lib/data-corrections";
import { useOpsRealtime } from "@/lib/use-ops-realtime";
import { formatDateTime, formatVnd } from "@/lib/order-ui";
import { FIELD_LABEL, type FieldDiff } from "@/lib/blockchain/integrity-compare";
import type { IntegrityFinding, ReplayResult, ReplayRow, ReplayStatus } from "@/lib/blockchain/integrity-analysis";

/** Quét nhanh trang đơn mới nhất theo chu kỳ này khi đang bật tự động. */
const LIVE_QUICK_MS = 15_000;
/** Quét lại toàn bộ lặng lẽ theo chu kỳ này để bắt cả đơn cũ bị sửa. */
const LIVE_FULL_MS = 5 * 60_000;

interface ScanPage {
  scanned: number;
  scannedOrderIds: string[];
  nextCursor: string | null;
  done: boolean;
  chainChecked: boolean;
  chainErrors: number;
  findings: IntegrityFinding[];
}

interface ReplayResponse {
  order: { id: string; trackingCode: string; status: string; createdAt: string };
  chain: { available: boolean; eventCount: number; error: string | null };
  replay: ReplayResult;
  findings: IntegrityFinding[];
  orderUpdateAudits: { count: number; lastAt: string | null };
}

const POLYGONSCAN_TX = "https://amoy.polygonscan.com/tx/";

const STATUS_STYLE: Record<ReplayStatus, { label: string; className: string }> = {
  match: { label: "Khớp", className: "border-dt-green/40 bg-dt-green/10 text-dt-green" },
  mismatch: { label: "Lệch", className: "border-dt-red/40 bg-dt-red/10 text-red-300" },
  pending: { label: "Chưa lên chain", className: "border-dt-yellow/40 bg-dt-yellow/10 text-dt-yellow" },
  db_only: { label: "Chỉ có ở database", className: "border-dt-yellow/40 bg-dt-yellow/10 text-dt-yellow" },
  chain_only: { label: "Chỉ có trên chain", className: "border-dt-red/40 bg-dt-red/10 text-red-300" },
};

/** Định dạng giá trị để hiển thị. */
function formatValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if ((field === "codAmount" || field === "totalFee") && Number.isFinite(Number(value))) return formatVnd(Number(value));
  if (field === "eventTime" || field === "confirmedAt") {
    const time = typeof value === "string" ? Date.parse(value) : NaN;
    return Number.isFinite(time) ? formatDateTime(new Date(time).toISOString()) : String(value);
  }
  return String(value);
}

/** Rút gọn chuỗi hash. */
function shortHash(hash: string): string {
  return hash.length > 14 ? `${hash.slice(0, 8)}…${hash.slice(-6)}` : hash;
}

/** Bảng so giá trị lúc ghi chain và giá trị hiện tại. */
function DiffTable({ diffs, snapshotTitle = "Lúc ghi lên chain" }: { diffs: FieldDiff[]; snapshotTitle?: string }): React.JSX.Element | null {
  if (diffs.length === 0) return null;
  return <div className="mt-2 overflow-x-auto rounded-md border border-dt-border">
    <table className="w-full min-w-[480px] text-left text-[11px]">
      <thead className="bg-dt-panel2 text-[10px] uppercase tracking-wide text-dt-muted"><tr><th className="px-3 py-2 font-medium">Trường</th><th className="px-3 py-2 font-medium">{snapshotTitle}</th><th className="px-3 py-2 font-medium">Hiện tại trong database</th></tr></thead>
      <tbody>{diffs.map((diff) => <tr key={diff.field} className="border-t border-dt-border/70">
        <td className="px-3 py-2 text-dt-muted">{FIELD_LABEL[diff.field] ?? diff.field}</td>
        <td className="break-all px-3 py-2">{formatValue(diff.field, diff.snapshot)}</td>
        <td className="break-all px-3 py-2 text-red-300">{formatValue(diff.field, diff.current)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

/** Thẻ hiển thị một sai lệch. */
function FindingCard({ finding, onReplay }: { finding: IntegrityFinding; onReplay: (trackingCode: string) => void }): React.JSX.Element {
  const critical = finding.severity === "critical";
  return <div className={`rounded-dt border p-3 text-[12px] ${critical ? "border-dt-red/40 bg-dt-red/5" : "border-dt-yellow/30 bg-dt-yellow/5"}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => onReplay(finding.trackingCode)} className="font-medium text-dt-yellow hover:underline">{finding.trackingCode}</button>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${critical ? "border-dt-red/40 text-red-300" : "border-dt-yellow/40 text-dt-yellow"}`}>{critical ? "Nghiêm trọng" : "Cảnh báo"}</span>
        {finding.auditExplained ? <span className="rounded-full border border-dt-border px-2 py-0.5 text-[10px] text-dt-muted">Có audit log sửa đơn</span> : null}
      </div>
      <button type="button" onClick={() => onReplay(finding.trackingCode)} className="inline-flex items-center gap-1 text-[11px] text-dt-muted hover:text-dt-text">Xem quy trình <ArrowRight size={12} /></button>
    </div>
    <p className="mt-2 leading-5">{finding.message}</p>
    <DiffTable diffs={finding.diffs} />
  </div>;
}

/** Quét toàn bộ đơn đã có sự kiện Blockchain: so dữ liệu hiện tại với bản chụp đã neo và với hash trên chain. */
function IntegrityReport({ onReplay }: { onReplay: (trackingCode: string) => void }): React.JSX.Element {
  const [findings, setFindings] = useState<IntegrityFinding[]>([]);
  const [scanned, setScanned] = useState(0);
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState(false);
  const [chainErrors, setChainErrors] = useState(0);
  const [withChain, setWithChain] = useState(true);
  const [filter, setFilter] = useState<"all" | "critical" | "warning">("all");
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef(false);
  // Sự cố chưa ghi nhận lấy từ sổ bền vững: vẫn hiện dù dữ liệu đã bị sửa lại và lượt quét mới không còn thấy.
  const [unresolved, setUnresolved] = useState<{ items: IncidentItem[]; total: number } | null>(null);
  const [unresolvedFailed, setUnresolvedFailed] = useState(false);

  /** Tải mục chưa xử lý. */
  const loadUnresolved = useCallback(async (): Promise<void> => {
    try {
      setUnresolved(await apiFetch<{ items: IncidentItem[]; total: number }>("/api/admin/integrity/incidents?status=unresolved"));
      setUnresolvedFailed(false);
    } catch {
      setUnresolvedFailed(true);
    }
  }, []);
  useEffect(() => { void loadUnresolved(); }, [loadUnresolved]);

  const [live, setLive] = useState(true);
  const [lastScanAt, setLastScanAt] = useState<Date | null>(null);
  const busyRef = useRef(false);
  const withChainRef = useRef(withChain);
  withChainRef.current = withChain;

  /**
   * Quét toàn bộ. Quét lặng lẽ (silent) gom kết quả rồi thay một lần, không làm bảng nhấp nháy.
   */
  const start = useCallback(async (silent = false): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    stopRef.current = false;
    if (!silent) {
      setRunning(true);
      setFinished(false);
      setFindings([]);
      setScanned(0);
      setChainErrors(0);
    }
    setError(null);
    let cursor: string | null = null;
    let totalScanned = 0;
    let totalChainErrors = 0;
    const collected: IntegrityFinding[] = [];
    try {
      for (;;) {
        const query: URLSearchParams = new URLSearchParams({ limit: "30", chain: withChainRef.current ? "1" : "0" });
        if (cursor) query.set("cursor", cursor);
        const page: ScanPage = await apiFetch<ScanPage>(`/api/admin/blockchain/integrity-scan?${query.toString()}`);
        totalScanned += page.scanned;
        totalChainErrors += page.chainErrors;
        collected.push(...page.findings);
        if (!silent) {
          setScanned((value) => value + page.scanned);
          setChainErrors((value) => value + page.chainErrors);
          setFindings((value) => [...value, ...page.findings]);
        }
        if (page.done || !page.nextCursor || (!silent && stopRef.current)) {
          if (!silent) setFinished(page.done);
          break;
        }
        cursor = page.nextCursor;
      }
      if (silent) {
        setScanned(totalScanned);
        setChainErrors(totalChainErrors);
        setFindings(collected);
        setFinished(true);
      }
      setLastScanAt(new Date());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không quét được dữ liệu.");
    } finally {
      busyRef.current = false;
      if (!silent) setRunning(false);
      await loadUnresolved();
    }
  }, [loadUnresolved]);

  /** Quét nhanh trang đơn mới nhất và thay kết quả của đúng những đơn đó. */
  const quickScan = useCallback(async (): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const page = await apiFetch<ScanPage>(`/api/admin/blockchain/integrity-scan?limit=30&chain=${withChainRef.current ? "1" : "0"}`);
      const replaced = new Set(page.scannedOrderIds);
      setFindings((value) => [...value.filter((finding) => !replaced.has(finding.orderId)), ...page.findings]);
      setScanned((value) => Math.max(value, page.scanned));
      setFinished(true);
      setLastScanAt(new Date());
      await loadUnresolved();
    } catch {
      // Lượt quét nền thất bại thì bỏ qua, lượt sau sẽ thử lại.
    } finally {
      busyRef.current = false;
    }
  }, [loadUnresolved]);

  // Tự quét ngay khi mở trang, không cần bấm nút.
  useEffect(() => { if (live) void start(); }, [live, start]);
  // Có thay đổi vận hành (nhập/xuất kho, phân công) thì quét lại đơn mới nhất.
  useOpsRealtime(() => { if (live) void quickScan(); });
  // Quét nền theo chu kỳ để bắt cả thay đổi trực tiếp trong database mà tín hiệu realtime không báo.
  useEffect(() => {
    if (!live) return;
    const quick = window.setInterval(() => { if (!document.hidden) void quickScan(); }, LIVE_QUICK_MS);
    const full = window.setInterval(() => { if (!document.hidden) void start(true); }, LIVE_FULL_MS);
    return () => { window.clearInterval(quick); window.clearInterval(full); };
  }, [live, quickScan, start]);

  const critical = findings.filter((finding) => finding.severity === "critical").length;
  const warnings = findings.length - critical;
  /** Danh sách sau khi lọc và sắp xếp. */
  const shown = findings.filter((finding) => filter === "all" || finding.severity === filter)
    .sort((a, b) => (a.severity === b.severity ? a.trackingCode.localeCompare(b.trackingCode) : a.severity === "critical" ? -1 : 1));
  const touched = scanned > 0 || running || finished;

  return <Card>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <CardLabel>Báo cáo toàn vẹn dữ liệu</CardLabel>
        <p className="mt-1 max-w-2xl text-[11px] leading-5 text-dt-muted">Dựng lại dữ liệu từ các bảng đơn hàng, giao nhận, kho rồi so với bản chụp đã neo lên blockchain. Phát hiện dữ liệu bị sửa hoặc xóa trực tiếp trong database. Chỉ đọc, không sửa gì.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[11px] text-dt-muted"><input type="checkbox" checked={withChain} disabled={running} onChange={(event) => setWithChain(event.target.checked)} /> Đối chiếu hash trên blockchain</label>
        <label className="flex items-center gap-2 text-[11px] text-dt-muted"><input type="checkbox" checked={live} onChange={(event) => setLive(event.target.checked)} /> Tự động quét (realtime)</label>
        {running ? <Button variant="secondary" onClick={() => { stopRef.current = true; }}><Square size={13} /> Dừng</Button> : <Button onClick={() => void start()}><ShieldCheck size={14} /> {touched ? "Quét lại" : "Quét toàn bộ"}</Button>}
      </div>
    </div>

    {unresolvedFailed ? <p role="alert" className="rounded-md border border-dt-yellow/30 bg-dt-yellow/5 px-3 py-2 text-[12px] text-dt-yellow">Không tải được sổ sự cố nên chưa biết còn sự cố nào chưa ghi nhận hay không.</p> : null}
    {unresolved && unresolved.total > 0 ? <div role="alert" className="rounded-dt border border-dt-red/40 bg-dt-red/10 p-3 text-[12px] text-red-200">
      <p className="flex items-center gap-2 font-semibold"><ShieldAlert size={14} /> Còn {unresolved.total} sự cố toàn vẹn chưa được ghi nhận nguyên nhân</p>
      <ul className="mt-2 space-y-1 leading-5">
        {unresolved.items.slice(0, 5).map((item) => <li key={item.id}><button type="button" onClick={() => onReplay(item.trackingCode)} className="font-mono text-dt-yellow hover:underline">{item.trackingCode}</button> · {INCIDENT_STATUS_LABEL[item.status]}: {item.message}</li>)}
      </ul>
      <Link href="/dashboard/admin/data-integrity" className="mt-2 inline-flex items-center gap-1 text-dt-yellow hover:underline">Mở sổ sự cố để ghi nhận <ArrowRight size={12} /></Link>
    </div> : null}

    {error ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}
    {live ? <p className="flex items-center gap-2 text-[11px] text-dt-muted"><span className="h-2 w-2 animate-pulse rounded-full bg-dt-green" /> Đang theo dõi realtime{lastScanAt ? ` · quét lúc ${lastScanAt.toLocaleTimeString("vi-VN")}` : ""}</p> : null}

    {touched ? <>
      <div className="grid gap-3 sm:grid-cols-3">
        <button type="button" onClick={() => setFilter("all")} className={`rounded-dt border bg-dt-panel2 p-3 text-left ${filter === "all" ? "border-dt-yellow" : "border-dt-border"}`}><p className="text-[11px] text-dt-muted">Đơn đã quét{running ? " (đang chạy...)" : ""}</p><p className="mt-1 text-xl font-semibold">{scanned}</p></button>
        <button type="button" onClick={() => setFilter("critical")} className={`rounded-dt border bg-dt-panel2 p-3 text-left ${filter === "critical" ? "border-dt-yellow" : "border-dt-border"}`}><p className="text-[11px] text-dt-muted">Nghiêm trọng</p><p className={`mt-1 text-xl font-semibold ${critical > 0 ? "text-red-300" : "text-dt-green"}`}>{critical}</p></button>
        <button type="button" onClick={() => setFilter("warning")} className={`rounded-dt border bg-dt-panel2 p-3 text-left ${filter === "warning" ? "border-dt-yellow" : "border-dt-border"}`}><p className="text-[11px] text-dt-muted">Cảnh báo</p><p className={`mt-1 text-xl font-semibold ${warnings > 0 ? "text-dt-yellow" : "text-dt-green"}`}>{warnings}</p></button>
      </div>
      {chainErrors > 0 ? <p className="text-[11px] text-dt-yellow">Không đọc được blockchain cho {chainErrors} đơn nên các đơn đó chỉ được so với bản chụp trong database.</p> : null}
      {finished && findings.length === 0 && !error ? <p className="flex items-center gap-2 rounded-md border border-dt-green/30 bg-dt-green/5 px-3 py-2 text-[12px] text-dt-green"><CheckCircle2 size={14} /> {unresolved && unresolved.total > 0 ? `Dữ liệu hiện tại của ${scanned} đơn đã quét không lệch, nhưng vẫn còn sự cố cũ chưa ghi nhận ở trên.` : `Không phát hiện bất thường trong ${scanned} đơn đã quét.`}</p> : null}
      <div className="space-y-2">{shown.map((finding, index) => <FindingCard key={`${finding.orderId}:${finding.code}:${finding.eventId ?? index}`} finding={finding} onReplay={onReplay} />)}</div>
      <p className="text-[10px] leading-4 text-dt-muted">Giới hạn: chỉ phát hiện thay đổi ở dữ liệu nằm trong hash (hàng hóa, COD, phí, mã người gửi/nhận và địa chỉ, ghi chú, ảnh, tọa độ, thời gian, thao tác kho). Nội dung chữ của địa chỉ và số điện thoại chưa nằm trong hash. Sự kiện chưa lên chain chưa có hash bất biến để đối chiếu.</p>
    </> : null}
  </Card>;
}

/** Một dòng so sánh database với chain. */
function RowView({ row }: { row: ReplayRow }): React.JSX.Element {
  const style = STATUS_STYLE[row.status];
  return <div className="rounded-dt border border-dt-border p-3 text-[12px]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-medium">{row.label}</p>
      <div className="flex items-center gap-2">
        {row.lateAnchor ? <span className="rounded-full border border-dt-border px-2 py-0.5 text-[10px] text-dt-muted">Ghi bổ sung muộn</span> : null}
        <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium ${style.className}`}>{style.label}</span>
      </div>
    </div>
    <div className="mt-2 grid gap-3 md:grid-cols-2">
      <div className="rounded-md bg-dt-panel2 p-2.5">
        <p className="text-[10px] uppercase tracking-wide text-dt-muted">Database</p>
        {row.db ? <><p className="mt-1">{row.db.summary}</p><p className="mt-1 text-[10px] text-dt-muted">{row.db.time ? formatDateTime(row.db.time) : "—"}</p></> : <p className="mt-1 text-dt-muted">Không có</p>}
      </div>
      <div className="rounded-md bg-dt-panel2 p-2.5">
        <p className="text-[10px] uppercase tracking-wide text-dt-muted">Blockchain</p>
        {row.chain ? <>
          <p className="mt-1 font-mono text-[11px]">Hash {shortHash(row.chain.hash)}</p>
          <p className="mt-1 text-[10px] text-dt-muted">{row.chain.time ? formatDateTime(row.chain.time) : "—"}{row.chain.blockNumber !== null ? ` · block ${row.chain.blockNumber}` : ""}</p>
          {row.chain.transactionHash ? <a href={`${POLYGONSCAN_TX}${row.chain.transactionHash}`} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[10px] text-dt-yellow hover:underline">Xem giao dịch <ExternalLink size={10} /></a> : null}
        </> : <p className="mt-1 text-dt-muted">{row.txStatus === "pending" || row.txStatus === "submitting" ? "Đang chờ ghi lên chain" : "Không có"}</p>}
      </div>
    </div>
    {row.reason && row.status !== "match" ? <p className="mt-2 text-[11px] text-dt-muted">{row.reason}</p> : null}
    <DiffTable diffs={row.diffs} />
  </div>;
}

/** Đặt quy trình của một đơn theo database cạnh quy trình đọc lại từ blockchain. */
function OrderReplay({ code, onCodeChange }: { code: string; onCodeChange: (value: string) => void }): React.JSX.Element {
  const [input, setInput] = useState(code);
  const [data, setData] = useState<ReplayResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async (trackingCode: string) => {
    const normalized = trackingCode.trim().toUpperCase();
    if (!normalized) return;
    setLoading(true);
    setError(null);
    try {
      setData(await apiFetch<ReplayResponse>(`/api/admin/blockchain/replay/${encodeURIComponent(normalized)}`));
    } catch (caught) {
      setData(null);
      setError(caught instanceof Error ? caught.message : "Không tải được quy trình đơn hàng.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setInput(code);
    if (code) void load(code);
  }, [code, load]);

  const counts = data ? {
    match: data.replay.rows.filter((row) => row.status === "match").length,
    bad: data.replay.rows.filter((row) => row.status === "mismatch" || row.status === "chain_only").length,
    waiting: data.replay.rows.filter((row) => row.status === "pending" || row.status === "db_only").length,
  } : null;

  return <Card>
    <div>
      <CardLabel>Đối chiếu quy trình đơn hàng</CardLabel>
      <p className="mt-1 max-w-2xl text-[11px] leading-5 text-dt-muted">Đọc lại hành trình của một đơn từ smart contract và đặt cạnh hành trình trong database để thấy mốc nào khớp, thiếu hoặc bị sửa.</p>
    </div>
    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); onCodeChange(input.trim().toUpperCase()); if (input.trim().toUpperCase() === code) void load(input); }}>
      <div className="w-full max-w-xs"><TextField label="Mã vận đơn" value={input} placeholder="DH20261119ABC123" maxLength={40} onChange={(event) => setInput(event.target.value)} /></div>
      <Button type="submit" disabled={loading || !input.trim()}><Search size={14} /> {loading ? "Đang tải..." : "Đối chiếu"}</Button>
    </form>
    {error ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}

    {data ? <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-dt-panel2 px-3 py-2 text-[11px] text-dt-muted">
        <span>Đơn <strong className="text-dt-text">{data.order.trackingCode}</strong></span>
        <span>Trạng thái database: <strong className="text-dt-text">{data.order.status}</strong></span>
        <span>Mốc cuối trên chain: <strong className="text-dt-text">{data.replay.chainLastEventType ?? "—"}</strong></span>
        <span>{data.chain.eventCount} sự kiện trên chain</span>
        {data.orderUpdateAudits.count > 0 ? <span>{data.orderUpdateAudits.count} lần sửa đơn có audit log</span> : null}
      </div>
      {data.replay.statusCheck.level === "suspicious" ? <p className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] leading-5 text-red-200"><strong>Trạng thái đơn bất thường:</strong> {data.replay.statusCheck.message}</p> : null}
      {data.replay.statusCheck.level === "ok" ? <p className="text-[11px] text-dt-muted">{data.replay.statusCheck.message}</p> : null}
      {data.chain.error ? <p className="rounded-md border border-dt-yellow/30 bg-dt-yellow/5 px-3 py-2 text-[11px] text-dt-yellow">{data.chain.error}</p> : null}
      {counts ? <div className="flex flex-wrap items-center gap-3 text-[12px]">
        <span className="inline-flex items-center gap-1 text-dt-green"><ShieldCheck size={14} /> {counts.match} mốc khớp</span>
        <span className={`inline-flex items-center gap-1 ${counts.bad > 0 ? "text-red-300" : "text-dt-muted"}`}><ShieldAlert size={14} /> {counts.bad} mốc bất thường</span>
        <span className="text-dt-muted">{counts.waiting} mốc chưa lên chain</span>
        {data.replay.sequenceMatches === false ? <span className="rounded-full border border-dt-red/40 bg-dt-red/10 px-2.5 py-0.5 text-[10px] text-red-300">Thứ tự trên chain khác thứ tự trong database</span> : null}
        {data.replay.sequenceMatches === true ? <span className="rounded-full border border-dt-green/40 bg-dt-green/10 px-2.5 py-0.5 text-[10px] text-dt-green">Thứ tự các mốc khớp</span> : null}
      </div> : null}
      {data.replay.rows.length === 0 ? <p className="text-[12px] text-dt-muted">Đơn này chưa có mốc nào được ghi nhận cho blockchain.</p> : null}
      <div className="space-y-2">{data.replay.rows.map((row) => <RowView key={row.key} row={row} />)}</div>
    </> : null}
  </Card>;
}

/** Khung liệt kê sự kiện lệch mã băm. */
export function BlockchainIntegrityPanel(): React.JSX.Element {
  const [replayCode, setReplayCode] = useState("");
  return <div className="space-y-4">
    <BlockchainMissingHash />
    <WarehouseOutboxBackfill />
    <BlockchainLateAnchor />
    <IntegrityReport onReplay={(code) => { setReplayCode(code); window.requestAnimationFrame(() => document.getElementById("blockchain-replay")?.scrollIntoView({ behavior: "smooth", block: "start" })); }} />
    <div id="blockchain-replay"><OrderReplay code={replayCode} onCodeChange={setReplayCode} /></div>
  </div>;
}
