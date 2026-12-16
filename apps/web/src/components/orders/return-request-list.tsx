// Danh sách yêu cầu trả hàng cho Admin và điều phối viên.

"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, CardLabel } from "@/components/ui/card";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";
import { RETURN_REASONS, RETURN_STATUS_LABEL, type ReturnReasonCode, type ReturnStatus } from "@/lib/return-rules";

interface Row {
  id: string; order_id: string; status: ReturnStatus; reason_code: ReturnReasonCode; requested_at: string;
  cod_action: string; cod_refunded_at: string | null; orders: { tracking_code: string } | null;
}

/** Danh sách yêu cầu trả hàng; bấm mã đơn để xem chi tiết và xử lý. */
export function ReturnRequestList({ orderBasePath }: { orderBasePath: string }): React.JSX.Element {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Row[]>("/api/return-requests")
      .then(setRows)
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Không tải được danh sách."));
  }, []);

  return (
    <Card>
      <CardLabel>Yêu cầu trả hàng</CardLabel>
      {error ? <p role="alert" className="text-[12px] text-red-300">{error}</p> : null}
      {!rows && !error ? <p className="text-[12px] text-dt-muted">Đang tải...</p> : null}
      {rows?.length === 0 ? <p className="text-[12px] text-dt-muted">Chưa có yêu cầu nào.</p> : null}
      <ul className="divide-y divide-dt-border">
        {rows?.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-[12px]">
            <div>
              <Link className="font-semibold text-dt-yellow" href={`${orderBasePath}/${row.order_id}`}>{row.orders?.tracking_code ?? row.order_id}</Link>
              <p className="text-dt-muted">{RETURN_REASONS[row.reason_code].label} · {formatDateTime(row.requested_at)}</p>
            </div>
            <span>{RETURN_STATUS_LABEL[row.status]}{row.status === "APPROVED" && row.cod_action === "REFUND_RECEIVER" && !row.cod_refunded_at ? " · chưa hoàn tiền hàng" : ""}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
