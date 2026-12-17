// Thẻ yêu cầu trả hàng trên trang chi tiết đơn: người nhận gửi, người gửi xác nhận, điều phối duyệt.

"use client";

import { useCallback, useEffect, useState } from "react";
import { ProofPhotoInput } from "@/components/delivery/proof-photo-input";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";
import {
  MAX_RETURN_IMAGES, MIN_DESCRIPTION_LENGTH, RETURN_REASONS, RETURN_STATUS_LABEL, returnFeeWaived, returnOrderFeePayer,
  type ReturnReasonCode, type ReturnStatus,
} from "@/lib/return-rules";

interface Data {
  request: {
    status: ReturnStatus; reason_code: ReturnReasonCode; description: string; image_urls: string[]; requested_at: string;
    sender_note: string | null; review_note: string | null; cod_action: string; cod_refunded_at: string | null; cod_refund_note: string | null;
  } | null;
  returnOrder: { tracking_code: string; statusName: string | null } | null;
  deadline: string | null;
  canRequest: boolean; canSenderRespond: boolean; canReview: boolean; canMarkRefunded: boolean;
}

/** Ai trả phí chiều hoàn theo lý do. */
function feeText(reason: ReturnReasonCode): string {
  if (returnFeeWaived(reason)) return "Hàng hư hỏng do vận chuyển: công ty chịu phí chiều hoàn, người gửi không mất phí.";
  return returnOrderFeePayer(reason) === "receiver"
    ? "Lỗi phía người gửi: người gửi trả phí chiều hoàn."
    : "Người nhận đổi ý: người nhận trả phí chiều hoàn khi shipper đến lấy hàng.";
}

/** Thẻ yêu cầu trả hàng; không có gì để làm hoặc xem thì không hiện. */
export function ReturnRequestCard({ orderId }: { orderId: string }): React.JSX.Element | null {
  const [data, setData] = useState<Data | null>(null);
  const [reason, setReason] = useState<ReturnReasonCode>("DAMAGED");
  const [description, setDescription] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/orders/${encodeURIComponent(orderId)}/return-request`;

  const load = useCallback(async () => {
    try {
      setData(await apiFetch<Data>(url));
    } catch {
      setData(null);
    }
  }, [url]);

  useEffect(() => { void load(); }, [load]);

  if (!data || (!data.request && !data.canRequest)) return null;
  const request = data.request;

  /** Gửi thao tác lên server rồi tải lại. */
  async function send(method: "POST" | "PATCH", body: object, confirmText: string): Promise<void> {
    if (!window.confirm(confirmText)) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(url, { method, body: JSON.stringify(body) });
      setNote("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thực hiện được. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  }
  const act = (action: string, confirmText: string) => () => void send("PATCH", { action, note: note.trim() || undefined }, confirmText);

  return (
    <Card>
      <CardLabel>Yêu cầu trả hàng</CardLabel>
      {request ? (
        <div className="space-y-2 text-[12px]">
          <p><strong>{RETURN_STATUS_LABEL[request.status]}</strong> · gửi lúc {formatDateTime(request.requested_at)}</p>
          <p>{RETURN_REASONS[request.reason_code].label}: {request.description}</p>
          <p className="text-dt-muted">{feeText(request.reason_code)}</p>
          <div className="flex flex-wrap gap-2">
            {request.image_urls.map((src, index) => (
              // eslint-disable-next-line @next/next/no-img-element
              <a key={src} href={src} target="_blank" rel="noreferrer"><img src={src} alt={`Ảnh chứng minh ${index + 1}`} className="h-20 w-20 rounded-dt object-cover" /></a>
            ))}
          </div>
          {request.sender_note ? <p>Người gửi: {request.sender_note}</p> : null}
          {request.review_note ? <p>Điều phối: {request.review_note}</p> : null}
          {data.returnOrder ? <p>Đơn hoàn: <strong>{data.returnOrder.tracking_code}</strong> ({data.returnOrder.statusName})</p> : null}
          {request.cod_action === "REFUND_RECEIVER" ? <p>Tiền hàng (COD): {request.cod_refunded_at ? `đã hoàn cho người nhận — ${request.cod_refund_note}` : "công ty đang giữ, hoàn cho người nhận sau khi người gửi nhận lại hàng."}</p> : null}
          {request.cod_action === "SENDER_REFUNDS" ? <p>Tiền hàng (COD) đã chuyển cho người gửi: người gửi tự hoàn cho người nhận. {request.cod_refunded_at ? `Đã ghi nhận — ${request.cod_refund_note}` : ""}</p> : null}
        </div>
      ) : (
        <div className="space-y-3 text-[12px]">
          <p className="text-dt-muted">Gửi được đến {data.deadline ? formatDateTime(data.deadline) : "hết thời hạn"}. Người gửi xác nhận, sau đó điều phối viên duyệt.</p>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-dt-muted">Lý do *</span>
            <select className="h-[42px] rounded-dt border border-dt-border bg-dt-panel2 px-3" value={reason} onChange={(event) => setReason(event.target.value as ReturnReasonCode)}>
              {Object.entries(RETURN_REASONS).map(([code, item]) => <option key={code} value={code}>{item.label}</option>)}
            </select>
          </label>
          <p className="text-dt-muted">{feeText(reason)}</p>
          <TextField label={`Mô tả (tối thiểu ${MIN_DESCRIPTION_LENGTH} ký tự)`} required value={description} maxLength={1000} onChange={(event) => setDescription(event.target.value)} />
          {images.map((src, index) => (
            <p key={src} className="flex items-center gap-2">Ảnh {index + 1} đã tải lên
              <button type="button" className="text-red-300" onClick={() => setImages(images.filter((item) => item !== src))}>Bỏ</button>
            </p>
          ))}
          {images.length < MAX_RETURN_IMAGES ? <ProofPhotoInput key={images.length} label="Ảnh chứng minh" required={images.length === 0} purpose="return_evidence" value={null} onChange={(src) => { if (src) setImages((current) => [...current, src]); }} /> : null}
          <Button disabled={saving || images.length === 0 || description.trim().length < MIN_DESCRIPTION_LENGTH} onClick={() => void send("POST", { reason_code: reason, description, image_urls: images }, "Gửi yêu cầu trả hàng?")}>{saving ? "Đang gửi..." : "Gửi yêu cầu"}</Button>
        </div>
      )}
      {data.canSenderRespond || data.canReview || data.canMarkRefunded ? (
        <div className="space-y-2">
          <TextField label={data.canMarkRefunded ? "Cách hoàn tiền (bắt buộc)" : "Ghi chú (bắt buộc khi từ chối hoặc xác nhận thay người gửi)"} value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            {data.canSenderRespond ? <>
              <Button disabled={saving} onClick={act("sender_accept", "Đồng ý nhận lại hàng?")}>Người gửi đồng ý</Button>
              <Button disabled={saving} onClick={act("sender_reject", "Không đồng ý trả hàng? Đây là kết luận cuối.")}>Người gửi không đồng ý</Button>
            </> : null}
            {data.canReview ? <>
              <Button disabled={saving} onClick={act("approve", "Duyệt và tạo đơn hoàn?")}>Duyệt, tạo đơn hoàn</Button>
              <Button disabled={saving} onClick={act("reject", "Từ chối yêu cầu trả hàng?")}>Từ chối</Button>
            </> : null}
            {data.canMarkRefunded ? <Button disabled={saving} onClick={act("cod_refunded", "Xác nhận đã hoàn tiền hàng cho người nhận?")}>Đã hoàn tiền hàng</Button> : null}
          </div>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-[12px] text-red-300">{error}</p> : null}
    </Card>
  );
}
