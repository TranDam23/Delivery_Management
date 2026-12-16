// Khung kiểm tra cấu hình blockchain.

"use client";

import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  RefreshCw,
  RotateCw,
  Send,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BlockchainTransactionStatus } from "@delivery/shared";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { ApiError, apiFetch } from "@/lib/api-client";

interface PreflightResult {
  status: "ready" | "not_ready";
  checks: {
    rpc: { ok: boolean; chainId: string | null };
    contractAddress: { ok: boolean };
    deployedBytecode: { ok: boolean };
    abi: { ok: boolean; probe: string };
    operator: {
      ok: boolean;
      isOperator: boolean | null;
      isOwner: boolean | null;
    };
    wallet?: { ok: boolean; balancePol: string | null; minBalancePol: string };
    blockchainWriteEnabled: boolean;
    blockchainManualDispatchOnly: boolean;
  };
}

interface IntegrityIssue {
  event_id: string;
  stored_event_data_hash: string | null;
  computed_event_data_hash: string | null;
  reason: string;
  last_detected_at: string;
  order_id: string | null;
  tracking_code: string | null;
  event_type: string | null;
  tx_status: string | null;
}

interface IntegrityIssuePage {
  issues: IntegrityIssue[];
  offset: number;
  pageSize: number;
  hasMore: boolean;
  total: number;
}

type EventStatusFilter =
  | "all"
  | typeof BlockchainTransactionStatus.PENDING
  | typeof BlockchainTransactionStatus.SUBMITTING
  | typeof BlockchainTransactionStatus.CONFIRMED
  | typeof BlockchainTransactionStatus.FAILED;

type EventPageSize = 5 | 10;

/** Bản ghi sự kiện blockchain. */
interface BlockchainEvent {
  id: string;
  order_id: string;
  tracking_code: string | null;
  event_type: string;
  tx_status: string;
  transaction_hash: string | null;
  block_number: number | null;
  created_at: string;
}

interface BlockchainEventPage {
  events: BlockchainEvent[];
  counts: {
    pending: number;
    submitting: number;
    confirmed: number;
    failed: number;
  };
  offset: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

interface DispatchResult {
  status?: string;
  confirmed?: number;
  submitted?: number;
  failed?: number;
  skipped?: number;
  unknown?: number;
}

interface ReconciliationResult {
  status: string;
  confirmed: number;
  failed: number;
  pending: number;
  errors: number;
  unknown: number;
  events: Array<{ eventId: string; outcome: string }>;
}

const EVENT_LABELS: Record<string, string> = {
  ORDER_CREATED: "Tạo đơn",
  PICKED_UP: "Đã lấy hàng",
  IN_WAREHOUSE: "Nhập kho",
  IN_TRANSIT: "Đang trung chuyển",
  DELIVERING: "Đang giao",
  DELIVERED: "Giao thành công",
  DELIVERY_FAILED: "Giao thất bại",
  RECEIVER_CONFIRMED: "Người nhận xác nhận",
  RETURNING: "Đang hoàn hàng",
};

/** Tên tiếng Việt của sự kiện. */
function eventLabel(eventType: string): string {
  return EVENT_LABELS[eventType] ?? eventType.replaceAll("_", " ");
}

/** Tên trạng thái. */
function statusLabel(status: string): string {
  switch (status) {
    case BlockchainTransactionStatus.PENDING: return "Chờ gửi";
    case BlockchainTransactionStatus.SUBMITTING: return "Đang gửi";
    case BlockchainTransactionStatus.CONFIRMED: return "Đã xác nhận";
    case BlockchainTransactionStatus.FAILED: return "Thất bại";
    default: return status;
  }
}

/** Màu theo trạng thái. */
function statusTone(status: string): string {
  switch (status) {
    case BlockchainTransactionStatus.CONFIRMED: return "border-dt-green/30 bg-dt-green/10 text-dt-green";
    case BlockchainTransactionStatus.PENDING: return "border-dt-yellow/30 bg-dt-yellow/10 text-dt-yellow";
    case BlockchainTransactionStatus.SUBMITTING: return "border-sky-400/30 bg-sky-400/10 text-sky-300";
    case BlockchainTransactionStatus.FAILED: return "border-dt-red/30 bg-dt-red/10 text-red-300";
    default: return "border-dt-border bg-dt-panel2 text-dt-muted";
  }
}

/** Định dạng mốc thời gian. */
function formatTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Không xác định"
    : new Intl.DateTimeFormat("vi-VN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/** Đường dẫn trình duyệt khối. */
function explorerUrl(hash: string | null): string | null {
  return hash && /^0x[0-9a-f]{64}$/i.test(hash)
    ? `https://amoy.polygonscan.com/tx/${hash}`
    : null;
}

/** Một dòng kết quả kiểm tra. */
function CheckRow({
  label,
  ok,
  detail,
}: {
  label: string;
  ok: boolean;
  detail: string;
}): React.JSX.Element {
  const Icon = ok ? CheckCircle2 : XCircle;

  return (
    <div className="flex items-start gap-3 border-b border-dt-border/70 py-3 last:border-0">
      <Icon
        size={17}
        aria-hidden="true"
        className={`mt-0.5 shrink-0 ${ok ? "text-dt-green" : "text-dt-red"}`}
      />
      <div>
        <p className="text-[12px] font-medium text-dt-text">{label}</p>
        <p className="mt-1 text-[11px] text-dt-muted">{detail}</p>
      </div>
    </div>
  );
}

/** Tên của cờ cảnh báo. */
function flagLabel(enabled: boolean): string {
  return enabled ? "Bật" : "Tắt";
}

/** Bộ lọc trạng thái sự kiện. */
function eventStatusFilter(value: string): EventStatusFilter {
  switch (value) {
    case BlockchainTransactionStatus.PENDING: return BlockchainTransactionStatus.PENDING;
    case BlockchainTransactionStatus.SUBMITTING: return BlockchainTransactionStatus.SUBMITTING;
    case BlockchainTransactionStatus.CONFIRMED: return BlockchainTransactionStatus.CONFIRMED;
    case BlockchainTransactionStatus.FAILED: return BlockchainTransactionStatus.FAILED;
    default:
      return "all";
  }
}

/** Số sự kiện mỗi trang. */
function eventPageSizeValue(value: string): EventPageSize {
  return value === "5" ? 5 : 10;
}

/** Đường dẫn API của trang sự kiện. */
function eventPageUrl(
  offset: number,
  pageSize: EventPageSize,
  status: EventStatusFilter,
  trackingCode: string,
): string {
  const params = new URLSearchParams({
    offset: String(offset),
    pageSize: String(pageSize),
    status,
  });
  if (trackingCode) params.set("trackingCode", trackingCode);
  return `/api/admin/blockchain/events?${params.toString()}`;
}

/** Khung kiểm tra cấu hình blockchain. */
export function BlockchainPreflightPanel(): React.JSX.Element {
  const [result, setResult] = useState<PreflightResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [eventPage, setEventPage] = useState<BlockchainEventPage | null>(null);
  const [eventLoading, setEventLoading] = useState(true);
  const [eventError, setEventError] = useState<string | null>(null);
  const [eventStatus, setEventStatus] = useState<EventStatusFilter>("all");
  const [eventPageSize, setEventPageSize] = useState<EventPageSize>(10);
  const [trackingCodeInput, setTrackingCodeInput] = useState("");
  const [trackingCodeFilter, setTrackingCodeFilter] = useState("");
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [integrityIssues, setIntegrityIssues] = useState<IntegrityIssue[]>([]);
  const [integrityError, setIntegrityError] = useState<string | null>(null);
  const [integrityHasMore, setIntegrityHasMore] = useState(false);
  const [integrityOffset, setIntegrityOffset] = useState(0);
  const [integrityTotal, setIntegrityTotal] = useState(0);
  const [integrityLoadingMore, setIntegrityLoadingMore] = useState(false);
  const requestId = useRef(0);

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async (): Promise<void> => {
    const currentRequestId = requestId.current + 1;
    requestId.current = currentRequestId;
    setLoading(true);
    setEventLoading(true);
    setError(null);
    setEventError(null);
    setIntegrityError(null);
    setIntegrityLoadingMore(false);

    const [preflight, issuePage, events] = await Promise.allSettled([
      apiFetch<PreflightResult>(
        "/api/admin/blockchain/preflight",
        { method: "GET", cache: "no-store" },
      ),
      apiFetch<IntegrityIssuePage>(
        "/api/admin/blockchain/integrity-issues?offset=0",
        { method: "GET", cache: "no-store" },
      ),
      apiFetch<BlockchainEventPage>(
        eventPageUrl(0, eventPageSize, eventStatus, trackingCodeFilter),
        { method: "GET", cache: "no-store" },
      ),
    ]);

    if (requestId.current === currentRequestId) {
      if (preflight.status === "fulfilled") {
        setResult(preflight.value);
      } else {
        const caught = preflight.reason;
        const message = caught instanceof ApiError
          ? caught.message
          : "Không thể kết nối tới dịch vụ preflight. Vui lòng thử lại.";
        setError(message);
        setResult(null);
      }

      if (issuePage.status === "fulfilled") {
        setIntegrityIssues(issuePage.value.issues);
        setIntegrityOffset(issuePage.value.issues.length);
        setIntegrityHasMore(issuePage.value.hasMore);
        setIntegrityTotal(issuePage.value.total);
      } else {
        const caught = issuePage.reason;
        setIntegrityError(caught instanceof ApiError
          ? caught.message
          : "Không thể tải danh sách Blockchain event lỗi integrity.");
        setIntegrityIssues([]);
        setIntegrityOffset(0);
        setIntegrityHasMore(false);
        setIntegrityTotal(0);
      }
      if (events.status === "fulfilled") {
        setEventPage(events.value);
      } else {
        const caught = events.reason;
        setEventError(caught instanceof ApiError
          ? caught.message
          : "Không thể tải danh sách Blockchain events.");
        setEventPage(null);
      }
      setLoading(false);
      setEventLoading(false);
    }
  }, [eventPageSize, eventStatus, trackingCodeFilter]);

  /** Tải một trang sự kiện. */
  const loadEventPage = useCallback(async (offset: number): Promise<void> => {
    const currentRequestId = requestId.current + 1;
    requestId.current = currentRequestId;
    setEventLoading(true);
    setEventError(null);
    try {
      const page = await apiFetch<BlockchainEventPage>(
        eventPageUrl(offset, eventPageSize, eventStatus, trackingCodeFilter),
        { method: "GET", cache: "no-store" },
      );
      if (requestId.current === currentRequestId) setEventPage(page);
    } catch (caught) {
      if (requestId.current === currentRequestId) {
        setEventError(caught instanceof ApiError
          ? caught.message
          : "Không thể tải danh sách Blockchain events.");
      }
    } finally {
      if (requestId.current === currentRequestId) setEventLoading(false);
    }
  }, [eventPageSize, eventStatus, trackingCodeFilter]);

  /** Tải thêm sai lệch. */
  const loadMoreIntegrityIssues = useCallback(async (): Promise<void> => {
    const currentRequestId = requestId.current;
    setIntegrityLoadingMore(true);
    setIntegrityError(null);
    try {
      const page = await apiFetch<IntegrityIssuePage>(
        `/api/admin/blockchain/integrity-issues?offset=${integrityOffset}`,
        { method: "GET", cache: "no-store" },
      );
      if (requestId.current === currentRequestId) {
        setIntegrityIssues((current) => [...current, ...page.issues]);
        setIntegrityOffset(integrityOffset + page.issues.length);
        setIntegrityHasMore(page.hasMore);
        setIntegrityTotal(page.total);
      }
    } catch (caught) {
      if (requestId.current === currentRequestId) {
        setIntegrityError(caught instanceof ApiError
          ? caught.message
          : "Không thể tải thêm Blockchain event lỗi integrity.");
      }
    } finally {
      if (requestId.current === currentRequestId) setIntegrityLoadingMore(false);
    }
  }, [integrityOffset]);

  useEffect(() => {
    void load();
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  /** Gửi một sự kiện lên blockchain. */
  async function dispatchEvent(event: BlockchainEvent): Promise<void> {
    if (!window.confirm(
      `Gửi giao dịch cho sự kiện ${event.event_type} của đơn ${event.tracking_code ?? event.order_id} lên Polygon Amoy?`,
    )) return;

    setActionBusy(event.id);
    setActionMessage(null);
    setActionError(null);
    try {
      const dispatch = await apiFetch<DispatchResult>("/api/admin/blockchain/dispatch-pending", {
        method: "POST",
        body: JSON.stringify({ eventId: event.id }),
      });
      setActionMessage(
        `Dispatcher trả trạng thái “${dispatch.status ?? "đã xử lý"}”`
        + (dispatch.submitted !== undefined ? ` · đã submit: ${dispatch.submitted}` : "")
        + (dispatch.confirmed !== undefined ? ` · confirmed: ${dispatch.confirmed}` : "")
        + (dispatch.unknown ? ` · cần kiểm tra: ${dispatch.unknown}` : ""),
      );
      await load();
    } catch (caught) {
      setActionError(caught instanceof ApiError
        ? caught.message
        : "Không thể dispatch Blockchain event.");
    } finally {
      setActionBusy(null);
    }
  }

  /** Đối soát các sự kiện. */
  async function reconcileEvents(): Promise<void> {
    if (!window.confirm(
      "Đối soát tối đa 10 transaction đang submitting. Thao tác này chỉ đọc receipt và không gửi giao dịch mới. Tiếp tục?",
    )) return;

    setActionBusy("reconcile");
    setActionMessage(null);
    setActionError(null);
    try {
      const reconciliation = await apiFetch<ReconciliationResult>(
        "/api/admin/blockchain/reconcile-submitting",
        { method: "POST" },
      );
      setActionMessage(
        `Đối soát hoàn tất · confirmed: ${reconciliation.confirmed}`
        + ` · failed: ${reconciliation.failed}`
        + ` · pending: ${reconciliation.pending}`
        + ` · cần kiểm tra: ${reconciliation.errors + reconciliation.unknown}`,
      );
      await load();
    } catch (caught) {
      setActionError(caught instanceof ApiError
        ? caught.message
        : "Không thể đối soát Blockchain events.");
    } finally {
      setActionBusy(null);
    }
  }

  const checks = result?.checks;
  const canDispatch = result?.status === "ready" && checks?.blockchainWriteEnabled === true;
  const pendingEventsOnPage = eventPage?.events.filter(
    (event) => event.tx_status === BlockchainTransactionStatus.PENDING,
  ) ?? [];

  return (
    <div className="mx-auto max-w-[1440px] px-5 py-6 md:px-8 md:py-8">
      <PageHeader
        heading="Blockchain"
        subtitle="Kiểm tra chỉ đọc khả năng kết nối và cấu hình Polygon Amoy."
        action={(
          <Button
            variant="secondary"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : undefined} />
            {loading ? "Đang kiểm tra..." : "Kiểm tra lại"}
          </Button>
        )}
      />

      <p className="mt-3 text-[11px] text-dt-muted">
        Giám sát Outbox và trạng thái Polygon Amoy. Dispatch thủ công gửi một giao dịch; đối soát chỉ đọc receipt.
      </p>

      <section className="mt-5" aria-label="Tổng quan Blockchain events">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {([
            ["PENDING", eventPage?.counts.pending ?? null, "Chờ gửi", "text-dt-yellow"],
            ["SUBMITTING", eventPage?.counts.submitting ?? null, "Đang gửi hoặc chờ receipt", "text-sky-300"],
            ["CONFIRMED", eventPage?.counts.confirmed ?? null, "Receipt đã xác minh", "text-dt-green"],
            ["FAILED", eventPage?.counts.failed ?? null, "Giao dịch thất bại", "text-red-300"],
          ] as const).map(([key, count, detail, tone]) => (
            <Card key={key} className="min-h-[112px]">
              <p className="text-[11px] font-medium text-dt-muted">{key}</p>
              <p className={`text-2xl font-semibold tracking-tight ${tone}`}>
                {count === null ? (eventLoading ? "—" : "Không có dữ liệu") : count.toLocaleString("vi-VN")}
              </p>
              <p className="text-[10px] text-dt-muted">{detail}</p>
            </Card>
          ))}
        </div>
      </section>

      <section className="mt-5" aria-label="Bảo trì Blockchain">
        <Card>
          <details>
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-dt focus-visible:outline focus-visible:outline-2 focus-visible:outline-dt-yellow [&::-webkit-details-marker]:hidden">
              <div>
                <CardLabel>Bảo trì Blockchain</CardLabel>
                <p className="mt-1 text-[11px] text-dt-muted">
                  Các thao tác ghi và đối soát thủ công dành cho ADMIN.
                </p>
              </div>
              <ChevronDown size={16} className="shrink-0 text-dt-muted" aria-hidden="true" />
            </summary>
            <div className="mt-4 space-y-4 border-t border-dt-border pt-4">
              <div className="space-y-3">
                <div>
                  <p className="text-[11px] font-medium text-dt-text">Dispatch thủ công</p>
                  <p className="mt-1 text-[10px] text-dt-muted">
                    Chỉ hiển thị event PENDING trên trang danh sách hiện tại.
                  </p>
                </div>
                {pendingEventsOnPage.length > 0 ? pendingEventsOnPage.map((event) => (
                  <div key={event.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-dt border border-dt-border bg-dt-panel2 p-3">
                    <p className="min-w-0 flex-1 text-[11px] text-dt-text">
                      {eventLabel(event.event_type)}
                      <span className="ml-2 text-dt-yellow">{event.tracking_code ?? "Không có mã vận đơn"}</span>
                    </p>
                    <Button
                      onClick={() => void dispatchEvent(event)}
                      disabled={!canDispatch || actionBusy !== null || eventLoading}
                      className="shrink-0"
                      aria-label={`Dispatch ${event.event_type} cho đơn ${event.tracking_code ?? event.order_id}`}
                    >
                      {actionBusy === event.id ? <RefreshCw size={13} className="animate-spin" /> : <Send size={13} />}
                      Dispatch thủ công
                    </Button>
                  </div>
                )) : (
                  <p className="rounded-dt border border-dt-border bg-dt-panel2 p-3 text-[10px] text-dt-muted">
                    Không có event PENDING trên trang hiện tại. Chọn bộ lọc “Chờ gửi” để tìm event cần dispatch.
                  </p>
                )}
                {!canDispatch ? (
                  <p className="text-[10px] text-dt-muted">
                    Dispatch đang khóa cho đến khi preflight sẵn sàng và cấu hình ghi Blockchain được bật.
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-dt border border-dt-border bg-dt-panel2 p-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-dt-text">Reconcile receipt</p>
                  <p className="mt-1 text-[10px] text-dt-muted">
                    Chỉ đọc receipt; không gửi lại transaction.
                    {eventPage?.counts.submitting
                      ? ` ${eventPage.counts.submitting} event đang submitting.`
                      : ""}
                  </p>
                </div>
                {eventPage?.counts.submitting ? (
                  <Button
                    variant="secondary"
                    onClick={() => void reconcileEvents()}
                    disabled={actionBusy !== null}
                    className="shrink-0"
                  >
                    {actionBusy === "reconcile" ? <RefreshCw size={13} className="animate-spin" /> : <RotateCw size={13} />}
                    Đối soát tối đa 10 event
                  </Button>
                ) : (
                  <p className="shrink-0 text-[10px] text-dt-muted">
                    Không có event cần đối soát.
                  </p>
                )}
              </div>
            </div>
          </details>
        </Card>
        {actionMessage ? (
          <p role="status" aria-live="polite" className="mt-3 rounded-dt border border-dt-green/30 bg-dt-green/10 px-3 py-2 text-[11px] text-dt-green">
            {actionMessage}
          </p>
        ) : null}
        {actionError ? (
          <p role="alert" className="mt-3 rounded-dt border border-dt-red/30 bg-dt-red/10 px-3 py-2 text-[11px] text-red-200">
            {actionError}
          </p>
        ) : null}
      </section>

      <section className="mt-5" aria-label="Blockchain Outbox events">
        <Card>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <CardLabel>Sự kiện theo đơn hàng</CardLabel>
              <p className="mt-1 text-[11px] text-dt-muted">
                {eventPage
                  ? `${eventPage.total.toLocaleString("vi-VN")} sự kiện${eventStatus === "all" ? "" : ` · ${statusLabel(eventStatus)}`}${trackingCodeFilter ? ` · mã ${trackingCodeFilter}` : ""}`
                  : "Dữ liệu lấy trực tiếp từ Blockchain Outbox."}
              </p>
            </div>
            <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.8fr)_minmax(9rem,1fr)_minmax(6rem,0.6fr)_auto]">
              <form
                className="flex min-w-0 flex-wrap items-end gap-2"
                onSubmit={(submit) => {
                  submit.preventDefault();
                  const nextTrackingCode = trackingCodeInput.trim().toUpperCase();
                  if (nextTrackingCode === trackingCodeFilter) {
                    void loadEventPage(0);
                  } else {
                    setTrackingCodeFilter(nextTrackingCode);
                  }
                }}
              >
                <label className="grid min-w-0 flex-1 gap-1 text-[11px] text-dt-muted" htmlFor="blockchain-tracking-search">
                  <span>Mã vận đơn chính xác</span>
                  <input
                    id="blockchain-tracking-search"
                    type="search"
                    autoComplete="off"
                    maxLength={40}
                    value={trackingCodeInput}
                    onChange={(change) => setTrackingCodeInput(change.target.value)}
                    placeholder="Nhập mã vận đơn"
                    className="h-10 min-w-0 w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 text-[11px] text-dt-text placeholder:text-dt-muted focus:border-dt-yellow focus:outline-none"
                  />
                </label>
                <Button type="submit" className="h-10 shrink-0 px-4" disabled={eventLoading}>Tìm</Button>
                {trackingCodeFilter ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-10 shrink-0 px-4"
                    onClick={() => {
                      setTrackingCodeInput("");
                      setTrackingCodeFilter("");
                    }}
                    disabled={eventLoading}
                  >
                    Xóa mã
                  </Button>
                ) : null}
              </form>
              <label className="grid gap-1 text-[11px] text-dt-muted" htmlFor="blockchain-event-status">
                <span>Lọc trạng thái</span>
                <select
                  id="blockchain-event-status"
                  value={eventStatus}
                  onChange={(change) => {
                    setEventStatus(eventStatusFilter(change.target.value));
                  }}
                  className="h-10 w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 text-[11px] text-dt-text focus:border-dt-yellow focus:outline-none"
                >
                  <option value="all">Tất cả</option>
                  <option value={BlockchainTransactionStatus.PENDING}>Chờ gửi</option>
                  <option value={BlockchainTransactionStatus.SUBMITTING}>Đang gửi</option>
                  <option value={BlockchainTransactionStatus.CONFIRMED}>Đã xác nhận</option>
                  <option value={BlockchainTransactionStatus.FAILED}>Thất bại</option>
                </select>
              </label>
              <label className="grid gap-1 text-[11px] text-dt-muted" htmlFor="blockchain-event-page-size">
                <span>Số dòng</span>
                <select
                  id="blockchain-event-page-size"
                  value={eventPageSize}
                  onChange={(change) => setEventPageSize(eventPageSizeValue(change.target.value))}
                  className="h-10 w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 text-[11px] text-dt-text focus:border-dt-yellow focus:outline-none"
                >
                  <option value={5}>5</option>
                  <option value={10}>10</option>
                </select>
              </label>
              <Button
                variant="secondary"
                className="h-10 w-full px-4 lg:w-auto"
                onClick={() => void load()}
                disabled={loading || eventLoading}
                aria-label="Làm mới danh sách Blockchain events"
              >
                <RefreshCw size={14} className={eventLoading ? "animate-spin" : undefined} />
                Làm mới
              </Button>
            </div>
          </div>

          {eventError ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-dt border border-dt-red/30 bg-dt-red/10 px-3 py-2 text-[11px] text-red-200">
              <span>{eventError}</span>
              <Button variant="secondary" onClick={() => void load()} disabled={eventLoading}>Thử lại</Button>
            </div>
          ) : null}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-[11px]">
              <thead>
                <tr className="border-b border-dt-border text-[10px] uppercase tracking-wide text-dt-muted">
                  <th scope="col" className="py-3 pr-4 font-medium">Sự kiện / đơn hàng</th>
                  <th scope="col" className="py-3 pr-4 font-medium">Trạng thái</th>
                  <th scope="col" className="py-3 pr-4 font-medium">Transaction hash</th>
                  <th scope="col" className="py-3 pr-4 font-medium">Khối</th>
                  <th scope="col" className="py-3 pr-4 font-medium">Tạo lúc</th>
                </tr>
              </thead>
              <tbody>
                {eventLoading ? (
                  <tr><td colSpan={5} className="py-8 text-center text-dt-muted">Đang tải Blockchain events...</td></tr>
                ) : eventError ? null : eventPage?.events.length ? eventPage.events.map((event) => {
                  const txUrl = event.tx_status === BlockchainTransactionStatus.CONFIRMED
                    ? explorerUrl(event.transaction_hash)
                    : null;
                  return (
                    <tr key={event.id} className="border-b border-dt-border/70 align-top last:border-0">
                      <td className="py-3 pr-4">
                        <p className="font-medium text-dt-text">{eventLabel(event.event_type)}</p>
                        <p className="mt-1 text-dt-yellow">{event.tracking_code ?? "Không có mã vận đơn"}</p>
                        <p className="mt-1 text-[9px] text-dt-muted">Event ID: <code>{event.id}</code></p>
                      </td>
                      <td className="py-3 pr-4">
                        <span className={`inline-flex rounded-full border px-2 py-1 text-[10px] ${statusTone(event.tx_status)}`}>
                          {statusLabel(event.tx_status)}
                        </span>
                      </td>
                      <td className="max-w-[260px] break-all py-3 pr-4 font-mono text-[10px] text-dt-muted">
                        {txUrl ? (
                          <a href={txUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-dt-yellow hover:underline">
                            {event.transaction_hash}
                            <ExternalLink size={12} aria-label="Mở Polygon Amoy explorer" />
                          </a>
                        ) : event.transaction_hash ?? "Chưa có hash"}
                      </td>
                      <td className="py-3 pr-4 text-dt-muted">{event.block_number ?? "—"}</td>
                      <td className="whitespace-nowrap py-3 pr-4 text-dt-muted">{formatTimestamp(event.created_at)}</td>
                    </tr>
                  );
                }) : (
                  <tr>
                    <td colSpan={5} className="py-9 text-center">
                      <ShieldAlert className="mx-auto text-dt-muted" size={20} aria-hidden="true" />
                      <p className="mt-2 text-[12px] font-medium text-dt-text">Không có Blockchain event phù hợp</p>
                      <p className="mt-1 text-[10px] text-dt-muted">Dữ liệu sẽ xuất hiện khi Outbox có sự kiện.</p>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {eventPage ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-dt-border pt-3">
              <p className="text-[10px] text-dt-muted">
                {eventPage.total === 0
                  ? "Chưa có sự kiện"
                  : `${eventPage.offset + 1}–${eventPage.offset + eventPage.events.length} / ${eventPage.total}`}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  onClick={() => void loadEventPage(Math.max(0, eventPage.offset - eventPage.pageSize))}
                  disabled={eventLoading || eventPage.offset === 0}
                >
                  <ArrowLeft size={13} /> Trước
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => void loadEventPage(eventPage.offset + eventPage.pageSize)}
                  disabled={eventLoading || !eventPage.hasMore}
                >
                  Sau <ArrowRight size={13} />
                </Button>
              </div>
            </div>
          ) : null}
        </Card>
      </section>

      <section className="mt-5" aria-label="Blockchain event lỗi integrity">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardLabel>Outbox cần ADMIN kiểm tra integrity</CardLabel>
            <span className="text-[11px] text-dt-muted">
              {integrityIssues.length} / {integrityTotal} lỗi
            </span>
          </div>
          {integrityError ? (
            <p role="alert" className="mt-3 text-[12px] text-red-200">{integrityError}</p>
          ) : null}
          {loading && integrityIssues.length === 0 && !integrityError ? (
            <p role="status" className="mt-3 text-[12px] text-dt-muted">
              Đang tải danh sách integrity...
            </p>
          ) : null}
          {!loading && !integrityError && integrityIssues.length === 0 ? (
            <p className="mt-3 text-[12px] text-dt-muted">
              Không có Blockchain event nào đang được ghi nhận lỗi integrity.
            </p>
          ) : null}
          <div className="mt-3 space-y-3">
            {integrityIssues.map((issue) => (
              <article
                key={issue.event_id}
                className="rounded-dt border border-dt-red/40 bg-dt-red/10 p-3 text-[11px]"
              >
                <p className="font-medium text-red-200">
                  {issue.event_type ?? "Event"} · {issue.tracking_code ?? issue.order_id ?? "Order không xác định"}
                </p>
                <p className="mt-1 text-dt-muted">
                  Event ID: <code className="break-all">{issue.event_id}</code>
                  {" · "}
                  Status: {issue.tx_status ?? "không xác định"}
                  {" · "}
                  Lý do: {issue.reason}
                </p>
                <p className="mt-2 text-dt-muted">
                  Stored hash: <code className="break-all">{issue.stored_event_data_hash ?? "không có"}</code>
                </p>
                <p className="text-dt-muted">
                  Computed hash: <code className="break-all">{issue.computed_event_data_hash ?? "không thể tính"}</code>
                </p>
                <p className="mt-1 text-dt-muted">
                  Phát hiện: {new Date(issue.last_detected_at).toLocaleString()}
                </p>
              </article>
            ))}
          </div>
          {integrityHasMore ? (
            <Button
              className="mt-3"
              variant="secondary"
              onClick={() => void loadMoreIntegrityIssues()}
              disabled={loading || integrityLoadingMore}
            >
              {integrityLoadingMore ? "Đang tải..." : "Tải thêm lỗi integrity"}
            </Button>
          ) : null}
        </Card>
      </section>

      {error ? (
        <div
          role="alert"
          className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200"
        >
          <span>{error}</span>
          <Button variant="secondary" onClick={() => void load()} disabled={loading}>
            Thử lại
          </Button>
        </div>
      ) : null}

      {loading && !result ? (
        <Card className="mt-5">
          <p role="status" className="text-[12px] text-dt-muted">
            Đang tải trạng thái Blockchain...
          </p>
        </Card>
      ) : null}

      {result && checks ? (
        <>
          <Card className="mt-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardLabel>Trạng thái tổng thể</CardLabel>
                <p
                  role="status"
                  className={`mt-2 text-lg font-semibold ${result.status === "ready" ? "text-dt-green" : "text-dt-yellow"}`}
                >
                  {result.status === "ready" ? "Sẵn sàng" : "Chưa sẵn sàng"}
                </p>
              </div>
              <span className="text-[11px] text-dt-muted">
                Mạng mục tiêu: Polygon Amoy · Chain ID 80002
              </span>
            </div>
          </Card>

          <section className="mt-5 grid gap-4 lg:grid-cols-2" aria-label="Các kiểm tra Blockchain">
            <Card>
              <CardLabel>Kết nối và contract</CardLabel>
              <CheckRow
                label="RPC"
                ok={checks.rpc.ok}
                detail={checks.rpc.chainId
                  ? `Chain ID nhận được: ${checks.rpc.chainId} · yêu cầu: 80002`
                  : "Không đọc được Chain ID từ RPC."}
              />
              <CheckRow
                label="Địa chỉ contract"
                ok={checks.contractAddress.ok}
                detail={checks.contractAddress.ok
                  ? "Địa chỉ contract đã cấu hình hợp lệ."
                  : "Địa chỉ contract thiếu hoặc không hợp lệ."}
              />
              <CheckRow
                label="Contract đã triển khai"
                ok={checks.deployedBytecode.ok}
                detail={checks.deployedBytecode.ok
                  ? "Đã tìm thấy bytecode tại địa chỉ contract."
                  : "Không tìm thấy bytecode contract."}
              />
              <CheckRow
                label="ABI probe"
                ok={checks.abi.ok}
                detail={checks.abi.ok
                  ? `Đọc được phương thức ${checks.abi.probe}; đây không phải kiểm tra toàn bộ ABI.`
                  : `Chưa đọc được phương thức ${checks.abi.probe}.`}
              />
            </Card>

            <div className="space-y-4">
              <Card>
                <CardLabel>Quyền Operator</CardLabel>
                <CheckRow
                  label="Quyền ghi contract"
                  ok={checks.operator.ok}
                  detail={checks.operator.ok
                    ? "Ví Operator được phép ghi theo kiểm tra quyền hiện tại."
                    : "Chưa xác nhận được quyền Operator hoặc quyền owner."}
                />
                <p className="text-[11px] text-dt-muted">
                  isOperator: {checks.operator.isOperator === null
                    ? "Chưa xác định"
                    : checks.operator.isOperator ? "Có" : "Không"}
                  {" · "}
                  owner: {checks.operator.isOwner === null
                    ? "Chưa xác định"
                    : checks.operator.isOwner ? "Có" : "Không"}
                </p>
                {checks.wallet ? (
                  <CheckRow
                    label="Số dư ví Operator (POL)"
                    ok={checks.wallet.ok}
                    detail={checks.wallet.balancePol === null
                      ? "Chưa đọc được số dư ví Operator."
                      : checks.wallet.ok
                        ? `Số dư ${checks.wallet.balancePol} POL, đủ phí gas.`
                        : `Số dư ${checks.wallet.balancePol} POL, thấp hơn ngưỡng ${checks.wallet.minBalancePol} POL. Hãy nạp thêm POL testnet.`}
                  />
                ) : null}
              </Card>

              <Card>
                <CardLabel>Cấu hình Blockchain</CardLabel>
                <div className="flex items-center justify-between gap-3 py-1 text-[12px]">
                  <span className="text-dt-muted">Ghi Blockchain</span>
                  <span className="font-medium text-dt-text">{flagLabel(checks.blockchainWriteEnabled)}</span>
                </div>
                <div className="flex items-center justify-between gap-3 py-1 text-[12px]">
                  <span className="text-dt-muted">Chỉ dispatch thủ công</span>
                  <span className="font-medium text-dt-text">{flagLabel(checks.blockchainManualDispatchOnly)}</span>
                </div>
              </Card>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
