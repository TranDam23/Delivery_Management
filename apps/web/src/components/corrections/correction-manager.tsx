// Quản lý yêu cầu điều chỉnh dữ liệu.

"use client";

import { Plus, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { OrderStatusCode, PackageCondition } from "@delivery/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SelectField, TextField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { apiFetch } from "@/lib/api-client";
import {
  CORRECTION_CATEGORIES,
  CORRECTION_CATEGORY_LABEL,
  CORRECTION_FIELDS,
  CORRECTION_STATUS_LABEL,
  CORRECTION_TABLE_LABEL,
  MIN_REASON_LENGTH,
  type CorrectionCategory,
  type CorrectionItem,
  type CorrectionTable,
} from "@/lib/data-corrections";
import { formatDateTime, formatVnd, statusLabel } from "@/lib/order-ui";

interface ListPayload { items: CorrectionItem[]; total: number; page: number; pageSize: number; currentUserId: string }

interface TargetsPayload {
  order: { id: string; trackingCode: string; statusCode: string | null; codAmount: number; totalFee: number };
  deliveryEvents: Array<{ id: string; eventTime: string; note: string | null; statusName: string | null }>;
  warehouseEvents: Array<{ id: string; eventType: string; eventTime: string; note: string | null; packageCondition: string | null; actualWeightKg: number | null; warehouseName: string | null }>;
  codTransactions: Array<{ id: string; amount: number; status: string }>;
}

interface SelectedTarget { table: CorrectionTable; id: string; label: string; values: Record<string, string> }

/** Các bộ lọc. */
const FILTERS = [["pending", "Chờ duyệt"], ["applied", "Đã áp dụng"], ["rejected", "Đã từ chối"], ["all", "Tất cả"]] as const;
const CONDITION_LABEL: Record<string, string> = { [PackageCondition.INTACT]: "Nguyên vẹn", [PackageCondition.DAMAGED]: "Hư hỏng" };

/** Đổi thời gian sang định dạng của ô nhập ngày giờ. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** Hiển thị một giá trị trường theo kiểu của nó (tiền, trạng thái, thời gian...). */
function displayValue(table: CorrectionTable, field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "(trống)";
  const kind = CORRECTION_FIELDS[table][field]?.kind;
  if (kind === "number") {
    const amount = Number(value);
    if (!Number.isNaN(amount)) return field === "actual_weight_kg" ? `${amount} kg` : formatVnd(amount);
  }
  if (kind === "status") return statusLabel({ code: String(value), name: String(value) });
  if (kind === "condition") return CONDITION_LABEL[String(value)] ?? String(value);
  if (kind === "datetime") return formatDateTime(String(value));
  return String(value);
}

/** Đổi dữ liệu thành danh sách mục có thể điều chỉnh. */
function targetsOf(payload: TargetsPayload): SelectedTarget[] {
  const targets: SelectedTarget[] = [{
    table: "orders", id: payload.order.id, label: `Đơn hàng ${payload.order.trackingCode}`,
    values: { status_code: payload.order.statusCode ?? "", cod_amount: String(payload.order.codAmount), total_fee: String(payload.order.totalFee) },
  }];
  for (const row of payload.deliveryEvents) {
    targets.push({ table: "delivery_events", id: row.id, label: `Giao nhận · ${row.statusName ?? "Sự kiện"} · ${formatDateTime(row.eventTime)}`, values: { note: row.note ?? "", event_time: toLocalInput(row.eventTime) } });
  }
  for (const row of payload.warehouseEvents) {
    targets.push({
      table: "warehouse_events", id: row.id,
      label: `Kho · ${row.eventType === "INBOUND" ? "Nhập kho" : "Xuất kho"}${row.warehouseName ? ` · ${row.warehouseName}` : ""} · ${formatDateTime(row.eventTime)}`,
      values: { note: row.note ?? "", event_time: toLocalInput(row.eventTime), package_condition: row.packageCondition ?? "", actual_weight_kg: row.actualWeightKg === null ? "" : String(row.actualWeightKg) },
    });
  }
  for (const row of payload.codTransactions) {
    targets.push({ table: "cod_transactions", id: row.id, label: `Giao dịch COD · ${formatVnd(row.amount)} · ${row.status}`, values: { amount: String(row.amount) } });
  }
  return targets;
}

/** Hộp thoại tạo yêu cầu điều chỉnh. */
function NewRequestModal({ onClose, onCreated }: { onClose: () => void; onCreated: (message: string) => void }): React.JSX.Element {
  const [code, setCode] = useState("");
  const [targets, setTargets] = useState<TargetsPayload | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [category, setCategory] = useState<CorrectionCategory>("DATA_ENTRY_ERROR");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Danh sách lựa chọn. */
  const options = useMemo(() => (targets ? targetsOf(targets) : []), [targets]);
  const selected = options.find((option) => option.id === selectedId) ?? null;

  /** Tìm kiếm. */
  async function search(): Promise<void> {
    setLoading(true);
    setError(null);
    setTargets(null);
    setSelectedId("");
    try {
      setTargets(await apiFetch<TargetsPayload>(`/api/admin/data-corrections/targets?trackingCode=${encodeURIComponent(code.trim())}`));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tìm được đơn hàng");
    } finally {
      setLoading(false);
    }
  }

  /** Chọn mục cần điều chỉnh. */
  function choose(option: SelectedTarget): void {
    setSelectedId(option.id);
    setDraft({ ...option.values });
    setError(null);
  }

  /** Kiểm tra và gửi biểu mẫu. */
  async function submit(): Promise<void> {
    if (!selected || !targets) return;
    const changes: Record<string, string | number> = {};
    for (const [field, config] of Object.entries(CORRECTION_FIELDS[selected.table])) {
      const next = (draft[field] ?? "").trim();
      const previous = (selected.values[field] ?? "").trim();
      if (next === previous) continue;
      if (config.kind === "number") {
        if (next === "" || Number.isNaN(Number(next))) { setError(`"${config.label}" phải là một số.`); return; }
        changes[field] = Number(next);
      } else if (config.kind === "datetime") {
        if (next === "") { setError(`"${config.label}" không được để trống.`); return; }
        changes[field] = new Date(next).toISOString();
      } else {
        if (next === "" && (config.kind === "status" || config.kind === "condition")) { setError(`"${config.label}" không được để trống.`); return; }
        changes[field] = next;
      }
    }
    if (Object.keys(changes).length === 0) { setError("Bạn chưa thay đổi giá trị nào."); return; }
    if (reason.trim().length < MIN_REASON_LENGTH) { setError(`Lý do phải có ít nhất ${MIN_REASON_LENGTH} ký tự.`); return; }
    setSaving(true);
    setError(null);
    try {
      const result = await apiFetch<{ id: string; status: "pending" | "applied"; singleAdminOverride: boolean; chainStatus: string | null; reasons: string[] }>("/api/admin/data-corrections", {
        method: "POST",
        body: JSON.stringify({ orderId: targets.order.id, targetTable: selected.table, targetId: selected.id, changes, category, reason: reason.trim() }),
      });
      onCreated(result.status === "applied"
        ? `Đã áp dụng điều chỉnh${result.singleAdminOverride ? " (hệ thống chỉ có một Admin nên tự duyệt, đã ghi nhận)" : ""}. Mốc điều chỉnh ${result.chainStatus === "queued" ? "đã được xếp hàng ghi lên Blockchain" : "chưa ghi lên Blockchain (ghi chain đang tắt)"}.`
        : `Đã gửi yêu cầu điều chỉnh${result.reasons.length ? ` (${result.reasons.join("; ")})` : ""}. Cần Admin duyệt trước khi áp dụng.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không gửi được yêu cầu điều chỉnh");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Yêu cầu điều chỉnh dữ liệu"
      description="Dữ liệu giao nhận không được sửa trực tiếp trong database. Mọi điều chỉnh phải có lý do, người duyệt và được ghi lại vĩnh viễn."
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose} disabled={saving}>Đóng</Button><Button onClick={() => void submit()} disabled={!selected || saving}>{saving ? "Đang gửi..." : "Gửi yêu cầu"}</Button></>}
    >
      <div className="space-y-4">
        <div className="flex items-end gap-2">
          <TextField label="Mã vận đơn" value={code} onChange={(event) => setCode(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && code.trim()) { event.preventDefault(); void search(); } }} wrapperClassName="flex-1" placeholder="Ví dụ DH2026…" />
          <Button variant="secondary" onClick={() => void search()} disabled={loading || code.trim().length < 4}><Search size={14} /> {loading ? "Đang tìm..." : "Tìm"}</Button>
        </div>

        {targets ? (
          <>
            <SelectField label="Bản ghi cần điều chỉnh" value={selectedId} onChange={(event) => { const option = options.find((item) => item.id === event.target.value); if (option) choose(option); else setSelectedId(""); }}>
              <option value="">Chọn bản ghi...</option>
              {options.map((option) => <option key={option.id} value={option.id}>{CORRECTION_TABLE_LABEL[option.table]} — {option.label}</option>)}
            </SelectField>

            {selected ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {Object.entries(CORRECTION_FIELDS[selected.table]).map(([field, config]) => {
                  const value = draft[field] ?? "";
                  const common = { label: `${config.label} (hiện tại: ${displayValue(selected.table, field, selected.values[field])})` };
                  if (config.kind === "status") {
                    return <SelectField key={field} {...common} value={value} onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}>
                      {Object.values(OrderStatusCode).map((code) => <option key={code} value={code}>{statusLabel({ code, name: code })}</option>)}
                    </SelectField>;
                  }
                  if (config.kind === "condition") {
                    return <SelectField key={field} {...common} value={value} onChange={(event) => setDraft({ ...draft, [field]: event.target.value })}>
                      <option value="">(chưa ghi)</option>
                      <option value={PackageCondition.INTACT}>Nguyên vẹn</option>
                      <option value={PackageCondition.DAMAGED}>Hư hỏng</option>
                    </SelectField>;
                  }
                  return <TextField key={field} {...common} type={config.kind === "number" ? "number" : config.kind === "datetime" ? "datetime-local" : "text"} min={config.kind === "number" ? "0" : undefined} step={config.kind === "number" ? "any" : undefined} value={value} onChange={(event) => setDraft({ ...draft, [field]: event.target.value })} />;
                })}
              </div>
            ) : null}

            {selected ? (
              <>
                <SelectField label="Nhóm lý do" value={category} onChange={(event) => setCategory(event.target.value as CorrectionCategory)}>
                  {CORRECTION_CATEGORIES.map((key) => <option key={key} value={key}>{CORRECTION_CATEGORY_LABEL[key]}</option>)}
                </SelectField>
                <label className="flex flex-col gap-[6px]">
                  <span className="text-[11px] font-medium text-dt-muted">Mô tả lý do * (tối thiểu {MIN_REASON_LENGTH} ký tự, {reason.trim().length} đã nhập)</span>
                  <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={3} maxLength={1000} className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[13px] text-dt-text focus:border-dt-yellow focus:outline-none" placeholder="Nêu rõ vì sao cần điều chỉnh, căn cứ (cuộc gọi, biên bản, ảnh...) và ai đã xác nhận." />
                </label>
              </>
            ) : null}
          </>
        ) : null}
        {error ? <p role="alert" className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}
      </div>
    </Modal>
  );
}

/** Danh sách yêu cầu điều chỉnh dữ liệu. Admin duyệt/từ chối; điều phối viên chỉ gửi yêu cầu và xem yêu cầu của mình. */
export function CorrectionManager({ canReview }: { canReview: boolean }): React.JSX.Element {
  const [filter, setFilter] = useState<string>("pending");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<ListPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      setResult(await apiFetch<ListPayload>(`/api/admin/data-corrections?status=${filter}&page=${page}`));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tải được danh sách điều chỉnh");
    } finally {
      setLoading(false);
    }
  }, [filter, page]);
  useEffect(() => { void load(); }, [load]);

  /** Duyệt hoặc từ chối yêu cầu điều chỉnh. */
  async function review(item: CorrectionItem, action: "approve" | "reject"): Promise<void> {
    let note: string | undefined;
    if (action === "reject") {
      const reason = window.prompt("Lý do từ chối yêu cầu điều chỉnh:", "");
      if (!reason?.trim()) return;
      note = reason.trim();
    } else if (!window.confirm(`Duyệt và áp dụng ngay điều chỉnh của đơn ${item.trackingCode}? Dữ liệu sẽ thay đổi và mốc điều chỉnh được ghi lại vĩnh viễn.`)) {
      return;
    }
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/admin/data-corrections/${item.id}`, { method: "PATCH", body: JSON.stringify({ action, note }) });
      setNotice(action === "approve" ? "Đã duyệt và áp dụng điều chỉnh." : "Đã từ chối yêu cầu điều chỉnh.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không xử lý được yêu cầu");
    } finally {
      setBusyId(null);
    }
  }

  const pages = Math.max(1, Math.ceil((result?.total ?? 0) / (result?.pageSize ?? 20)));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map(([value, label]) => (
            <button key={value} type="button" onClick={() => { setFilter(value); setPage(1); }} className={`rounded-full px-3 py-1.5 text-xs ${filter === value ? "bg-dt-yellow text-dt-bg" : "bg-dt-panel2 text-dt-muted hover:text-dt-text"}`}>{label}</button>
          ))}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : undefined} /> Làm mới</Button>
          <Button onClick={() => setCreating(true)}><Plus size={14} /> Yêu cầu điều chỉnh</Button>
        </div>
      </div>
      {error ? <p role="alert" className="rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
      {notice ? <p role="status" className="rounded-dt border border-dt-green/30 bg-dt-green/10 px-4 py-3 text-[12px] text-dt-green">{notice}</p> : null}

      {!loading && (result?.items.length ?? 0) === 0 ? <p className="text-sm text-dt-muted">Không có yêu cầu nào.</p> : null}
      {result?.items.map((item) => {
        const fields = CORRECTION_FIELDS[item.targetTable] ?? {};
        const mine = item.requestedBy === result.currentUserId;
        return (
          <Card key={item.id}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-mono text-[13px] font-semibold text-dt-yellow">{item.trackingCode}</p>
                <p className="text-xs text-dt-muted">{CORRECTION_TABLE_LABEL[item.targetTable]} · {CORRECTION_CATEGORY_LABEL[item.category]} · {item.requestedByName} · {formatDateTime(item.requestedAt)}</p>
              </div>
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-medium ${item.status === "applied" ? "bg-dt-green/10 text-dt-green" : item.status === "rejected" ? "bg-dt-red/10 text-red-300" : "bg-dt-yellow/10 text-dt-yellow"}`}>{CORRECTION_STATUS_LABEL[item.status] ?? item.status}</span>
            </div>
            <ul className="mt-2 space-y-1 text-[12px]">
              {Object.keys(item.fieldChanges).map((field) => (
                <li key={field}><span className="text-dt-muted">{fields[field]?.label ?? field}:</span> {displayValue(item.targetTable, field, item.oldValues[field])} <span className="text-dt-muted">→</span> <strong>{displayValue(item.targetTable, field, item.fieldChanges[field])}</strong></li>
              ))}
            </ul>
            <p className="mt-2 text-[12px]"><span className="text-dt-muted">Lý do:</span> {item.reason}</p>
            {item.reviewedAt ? <p className="mt-1 text-[11px] text-dt-muted">{item.status === "rejected" ? "Từ chối" : "Duyệt"} bởi {item.reviewedByName ?? "—"} lúc {formatDateTime(item.reviewedAt)}{item.reviewNote ? ` · ${item.reviewNote}` : ""}{item.singleAdminOverride ? " · tự duyệt vì hệ thống chỉ có một Admin" : ""}</p> : null}
            {item.status === "pending" && item.requiresSecondApproval ? <p className="mt-1 text-[11px] text-dt-yellow">Điều chỉnh này cần một Admin duyệt{mine ? " (không phải người tạo yêu cầu, trừ khi hệ thống chỉ có một Admin)" : ""}.</p> : null}
            {canReview && item.status === "pending" ? (
              <div className="mt-3 flex gap-2">
                <Button disabled={busyId === item.id} onClick={() => void review(item, "approve")}>Duyệt và áp dụng</Button>
                <Button variant="secondary" disabled={busyId === item.id} onClick={() => void review(item, "reject")}>Từ chối</Button>
              </div>
            ) : null}
          </Card>
        );
      })}
      {pages > 1 ? <div className="flex items-center justify-end gap-3 text-[11px] text-dt-muted">
        <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</Button>
        <span>Trang {page}/{pages}</span>
        <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Sau</Button>
      </div> : null}

      {creating ? <NewRequestModal onClose={() => setCreating(false)} onCreated={(message) => { setCreating(false); setNotice(message); setFilter("all"); setPage(1); void load(); }} /> : null}
    </div>
  );
}
