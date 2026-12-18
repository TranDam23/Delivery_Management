// Banner đỏ khi hết slot shipper và nút phân công tự động trên màn hình điều phối.

"use client";

import { RoleCode } from "@delivery/shared";
import { TriangleAlert, Wand2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api-client";
import { useOpsRealtime } from "@/lib/use-ops-realtime";

interface BlockedGroup {
  warehouseId: string;
  warehouseName: string;
  legType: "PICKUP" | "LAST_MILE";
  waiting: number;
  reason: "NO_SHIPPER" | "NO_SLOT";
}
interface Status { ready: number; blocked: BlockedGroup[] }
interface RunResult extends Status { assigned: number }

/** Tải lại định kỳ vì slot đổi khi shipper được duyệt thêm đơn hoặc sang ngày mới. */
const REFRESH_MS = 60_000;

/** Tình trạng phân công tự động: cảnh báo đỏ khi chặng chờ mà không còn shipper nhận được. */
export function AutoAssignPanel({ roleCode }: { roleCode: RoleCode }): React.JSX.Element | null {
  const enabled = roleCode === RoleCode.ADMIN || roleCode === RoleCode.DISPATCHER;
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    if (!enabled) return;
    try {
      setStatus(await apiFetch<Status>("/api/auto-assign"));
    } catch {
      // Không tải được thì giữ trạng thái cũ, lần sau thử lại.
    }
  }, [enabled]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);
  useOpsRealtime(() => { void load(); });

  /** Phân công đều tất cả chặng đang chờ. */
  async function run(): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiFetch<RunResult>("/api/auto-assign", { method: "POST" });
      setStatus({ ready: result.ready - result.assigned, blocked: result.blocked });
      setNotice(result.assigned > 0 ? `Đã tự động phân công ${result.assigned} chặng.` : "Không có chặng nào phân công thêm được.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không phân công tự động được.");
    } finally {
      setBusy(false);
    }
  }

  if (!enabled) return null;
  const blocked = status?.blocked ?? [];
  return (
    <div className="mt-5 space-y-3">
      {blocked.length > 0 ? (
        <div role="alert" className="rounded-dt border border-dt-red/60 bg-dt-red/15 p-4 text-[12px] text-red-100">
          <p className="flex items-center gap-2 text-[13px] font-semibold"><TriangleAlert size={16} /> Hết slot shipper, có đơn chưa phân công được</p>
          <ul className="mt-2 space-y-1 leading-5">
            {blocked.map((group) => (
              <li key={`${group.warehouseId}:${group.legType}`}>
                <strong>{group.warehouseName}</strong>: {group.waiting} chặng {group.legType === "PICKUP" ? "lấy hàng" : "giao hàng"} đang chờ,{" "}
                {group.reason === "NO_SHIPPER" ? "kho chưa có shipper phù hợp." : "toàn bộ shipper đã đủ đơn hôm nay."}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-red-200/80">Duyệt thêm đơn cho shipper hoặc bổ sung shipper. Hệ thống tự phân công ngay khi có slot.</p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 rounded-dt border border-dt-border bg-dt-panel px-4 py-3">
        <div className="min-w-0 flex-1 text-[11px] leading-5 text-dt-muted">
          Phân công tự động chia đều chặng chờ cho shipper ít đơn nhất còn slot trong kho vận hành.
          {status ? ` Đang chờ phân công: ${status.ready} chặng.` : ""}
        </div>
        <Button disabled={busy} onClick={() => void run()}><Wand2 size={14} /> {busy ? "Đang phân công..." : "Phân công tự động"}</Button>
      </div>
      {notice ? <p className="text-[12px] text-dt-green">{notice}</p> : null}
      {error ? <p role="alert" className="text-[12px] text-red-300">{error}</p> : null}
    </div>
  );
}
