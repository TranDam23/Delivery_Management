// Sửa và hủy đơn.

"use client";

import { Ban, Pencil } from "lucide-react";
import { useState } from "react";
import {
  OrderEditLevel,
  canCancelOrderStatus,
  cancelNeedsRefundNote,
  orderEditLevel,
} from "@delivery/shared";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { SelectField, TextField } from "@/components/ui/field";
import { ItemTypeField } from "@/components/orders/item-type-field";
import { apiFetch } from "@/lib/api-client";
import { dimensionsRequired } from "@/lib/item-types";
import type { OrderDetail } from "@/lib/order-ui";

interface OrderModifyActionsProps {
  order: OrderDetail;
  statusCode: string | null;
  receiverPhone: string;
  onChanged: () => void;
}

/** Nút Sửa đơn / Hủy đơn; hiện theo trạng thái đơn, server vẫn kiểm tra lại mọi điều kiện. */
export function OrderModifyActions({ order, statusCode, receiverPhone, onChanged }: OrderModifyActionsProps): React.JSX.Element | null {
  const [dialog, setDialog] = useState<"edit" | "cancel" | null>(null);
  const level = orderEditLevel(statusCode);
  const canCancel = canCancelOrderStatus(statusCode);
  if (level === OrderEditLevel.NONE && !canCancel) return null;

  /** Đã hoàn thành. */
  function done(): void {
    setDialog(null);
    onChanged();
  }

  return (
    <>
      {level !== OrderEditLevel.NONE ? <Button variant="secondary" onClick={() => setDialog("edit")}><Pencil size={14} /> Sửa đơn</Button> : null}
      {canCancel ? <Button variant="danger" onClick={() => setDialog("cancel")}><Ban size={14} /> Hủy đơn</Button> : null}
      {dialog === "edit" ? <EditOrderDialog order={order} level={level} receiverPhone={receiverPhone} onClose={() => setDialog(null)} onDone={done} /> : null}
      {dialog === "cancel" ? <CancelOrderDialog order={order} onClose={() => setDialog(null)} onDone={done} /> : null}
    </>
  );
}

interface ItemDraft {
  item_name: string;
  item_type: string;
  quantity: string;
  weight: string;
  length: string;
  width: string;
  height: string;
  declared_value: string;
  note: string;
}

/** Đổi dữ liệu sang dạng nhập liệu. */
function toDraft(item: OrderDetail["order_items"][number]): ItemDraft {
  /** Nội dung chữ. */
  const text = (value: number | null): string => (value === null || value === undefined ? "" : String(Number(value)));
  return {
    item_name: item.item_name,
    item_type: item.item_type ?? "",
    quantity: String(item.quantity),
    weight: text(item.weight),
    length: text(item.length),
    width: text(item.width),
    height: text(item.height),
    declared_value: text(item.declared_value),
    note: item.note ?? "",
  };
}

/** Đổi thành số, để trống nếu không nhập. */
function optionalNumber(value: string): number | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : Number(trimmed);
}

/** Hộp thoại sửa đơn. */
function EditOrderDialog({ order, level, receiverPhone, onClose, onDone }: {
  order: OrderDetail;
  level: OrderEditLevel;
  receiverPhone: string;
  onClose: () => void;
  onDone: () => void;
}): React.JSX.Element {
  const full = level === OrderEditLevel.FULL;
  const [note, setNote] = useState(order.note ?? "");
  const [phone, setPhone] = useState(receiverPhone);
  const [cod, setCod] = useState(String(Number(order.cod_amount) || 0));
  const [service, setService] = useState(order.service_type);
  const [items, setItems] = useState<ItemDraft[]>(order.order_items.map(toDraft));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Cập nhật một mặt hàng. */
  function updateItem(index: number, patch: Partial<ItemDraft>): void {
    setItems((current) => current.map((item, position) => (position === index ? { ...item, ...patch } : item)));
  }

  /** Lưu thay đổi. */
  async function save(): Promise<void> {
    setError(null);
    if (phone.trim() && !/^0\d{9}$/.test(phone.trim())) {
      setError("Số điện thoại phải có 10 chữ số và bắt đầu bằng 0.");
      return;
    }
    const body: Record<string, unknown> = {};
    if (note.trim() !== (order.note ?? "").trim()) body.note = note.trim() === "" ? null : note.trim();
    if (phone.trim() && phone.trim() !== receiverPhone) body.receiver_phone = phone.trim();

    if (full) {
      const codValue = Number(cod || 0);
      if (!Number.isFinite(codValue) || codValue < 0) {
        setError("Số tiền COD không hợp lệ.");
        return;
      }
      if (codValue !== Number(order.cod_amount)) body.cod_amount = codValue;
      if (service !== order.service_type) body.service_type = service;

      const original = JSON.stringify(order.order_items.map(toDraft));
      if (JSON.stringify(items) !== original) {
        for (const [index, item] of items.entries()) {
          if (!item.item_name.trim()) { setError(`Mặt hàng ${index + 1}: cần nhập tên hàng.`); return; }
          if (!item.weight.trim() || !(Number(item.weight) > 0)) { setError(`Mặt hàng ${index + 1}: cần nhập khối lượng lớn hơn 0.`); return; }
          if (dimensionsRequired(item.item_type) && !(Number(item.length) > 0 && Number(item.width) > 0 && Number(item.height) > 0)) {
            setError(`Mặt hàng ${index + 1}: hàng hóa cần nhập đủ dài, rộng, cao (cm). Riêng thư/tài liệu chỉ cần khối lượng.`);
            return;
          }
        }
        body.items = items.map((item) => ({
          item_name: item.item_name.trim(),
          item_type: item.item_type.trim() || undefined,
          quantity: Number(item.quantity) || 1,
          weight: Number(item.weight),
          length: optionalNumber(item.length),
          width: optionalNumber(item.width),
          height: optionalNumber(item.height),
          declared_value: optionalNumber(item.declared_value),
          note: item.note.trim() || undefined,
        }));
      }
    }

    if (Object.keys(body).length === 0) {
      setError("Bạn chưa thay đổi thông tin nào.");
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/orders/${encodeURIComponent(order.id)}`, { method: "PATCH", body: JSON.stringify(body) });
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thể cập nhật đơn hàng.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={`Sửa đơn ${order.tracking_code}`}
      description={full ? "Đơn chưa phân công nên sửa được toàn bộ thông tin bên dưới. Phí vận chuyển sẽ được tính lại." : "Đơn đã phân công cho shipper nên chỉ sửa được ghi chú giao hàng và số điện thoại người nhận."}
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose} disabled={saving}>Đóng</Button><Button onClick={() => void save()} disabled={saving}>{saving ? "Đang lưu..." : "Lưu thay đổi"}</Button></>}
    >
      <div className="space-y-4">
        <TextField label="Số điện thoại người nhận" value={phone} inputMode="tel" maxLength={10} onChange={(event) => setPhone(event.target.value)} hint="Cập nhật số liên hệ trên địa chỉ giao hàng của đơn này." />
        <label className="flex flex-col gap-[6px]">
          <span className="text-[11px] font-medium text-dt-muted">Ghi chú giao hàng</span>
          <textarea value={note} maxLength={1000} rows={3} onChange={(event) => setNote(event.target.value)} className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[13px] text-dt-text focus:border-dt-yellow focus:outline-none" />
        </label>

        {full ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectField label="Dịch vụ" value={service} onChange={(event) => setService(event.target.value)}>
                <option value="standard">Tiêu chuẩn</option>
                <option value="express">Nhanh</option>
                <option value="same_day">Trong ngày (nội tỉnh)</option>
              </SelectField>
              <TextField label="Tiền thu hộ COD (VND)" type="number" min={0} value={cod} onChange={(event) => setCod(event.target.value)} />
            </div>

            <div className="space-y-3">
              <p className="text-[12px] font-medium">Hàng hóa</p>
              {items.map((item, index) => (
                <div key={index} className="space-y-3 rounded-dt border border-dt-border p-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <TextField label="Tên hàng" required value={item.item_name} maxLength={200} onChange={(event) => updateItem(index, { item_name: event.target.value })} />
                    <ItemTypeField value={item.item_type} onChange={(value) => updateItem(index, { item_type: value })} />
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <TextField label="Số lượng" type="number" min={1} value={item.quantity} onChange={(event) => updateItem(index, { quantity: event.target.value })} />
                    <TextField label="Khối lượng (kg)" required type="number" min={0} step="0.01" value={item.weight} onChange={(event) => updateItem(index, { weight: event.target.value })} />
                    <TextField label="Dài (cm)" type="number" min={0} step="0.01" value={item.length} onChange={(event) => updateItem(index, { length: event.target.value })} />
                    <TextField label="Rộng (cm)" type="number" min={0} step="0.01" value={item.width} onChange={(event) => updateItem(index, { width: event.target.value })} />
                    <TextField label="Cao (cm)" type="number" min={0} step="0.01" value={item.height} onChange={(event) => updateItem(index, { height: event.target.value })} />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <TextField label="Giá trị khai báo (VND)" type="number" min={0} value={item.declared_value} onChange={(event) => updateItem(index, { declared_value: event.target.value })} />
                    <TextField label="Ghi chú hàng" value={item.note} maxLength={1000} onChange={(event) => updateItem(index, { note: event.target.value })} />
                  </div>
                </div>
              ))}
            </div>
            {order.shipping_payment_status === "paid" || order.shipping_transferred_at
              ? <p className="rounded-md border border-dt-yellow/30 bg-dt-yellow/5 px-3 py-2 text-[11px] text-dt-muted">Phí vận chuyển đã thu hoặc đã báo chuyển khoản nên không thể đổi hàng hóa hoặc dịch vụ làm thay đổi phí. Nếu cần, hãy hủy đơn và tạo lại.</p>
              : null}
          </>
        ) : null}

        <p className="text-[11px] text-dt-muted">Địa chỉ và người nhận không sửa được sau khi tạo đơn vì ảnh hưởng kho và tuyến vận chuyển. Cần đổi thì hãy hủy đơn và tạo đơn mới.</p>
        {error ? <p className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}
      </div>
    </Modal>
  );
}

/** Hộp thoại hủy đơn. */
function CancelOrderDialog({ order, onClose, onDone }: { order: OrderDetail; onClose: () => void; onDone: () => void }): React.JSX.Element {
  const refundNeeded = cancelNeedsRefundNote(order);
  const [reason, setReason] = useState("");
  const [refundNote, setRefundNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Xác nhận thao tác rồi gửi lên server. */
  async function confirm(): Promise<void> {
    setError(null);
    if (reason.trim().length < 5) { setError("Vui lòng nhập lý do hủy (ít nhất 5 ký tự)."); return; }
    if (refundNeeded && !refundNote.trim()) { setError("Đơn đã thu phí vận chuyển. Hãy nhập ghi chú hoàn phí."); return; }
    setSaving(true);
    try {
      await apiFetch(`/api/orders/${encodeURIComponent(order.id)}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim(), ...(refundNeeded ? { refund_note: refundNote.trim() } : {}) }),
      });
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không thể hủy đơn hàng.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={`Hủy đơn ${order.tracking_code}`}
      description="Chỉ hủy được trước khi shipper lấy hàng. Đơn đã hủy không thể khôi phục; các chặng vận chuyển chưa chạy sẽ bị hủy theo."
      onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose} disabled={saving}>Giữ đơn</Button><Button variant="danger" onClick={() => void confirm()} disabled={saving}>{saving ? "Đang hủy..." : "Xác nhận hủy đơn"}</Button></>}
    >
      <div className="space-y-4">
        <label className="flex flex-col gap-[6px]">
          <span className="text-[11px] font-medium text-dt-muted">Lý do hủy *</span>
          <textarea value={reason} maxLength={500} rows={3} onChange={(event) => setReason(event.target.value)} className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[13px] text-dt-text focus:border-dt-yellow focus:outline-none" />
        </label>
        {refundNeeded ? (
          <label className="flex flex-col gap-[6px]">
            <span className="text-[11px] font-medium text-dt-muted">Ghi chú hoàn phí vận chuyển *</span>
            <textarea value={refundNote} maxLength={500} rows={2} placeholder="Ví dụ: Hoàn 25.000đ qua chuyển khoản ngày..." onChange={(event) => setRefundNote(event.target.value)} className="w-full rounded-dt border border-dt-border bg-dt-panel2 px-3 py-2 text-[13px] text-dt-text focus:border-dt-yellow focus:outline-none" />
            <span className="text-[11px] text-dt-muted">Phí vận chuyển đã được thu hoặc người trả đã báo chuyển khoản. Hệ thống chỉ ghi nhận ghi chú hoàn phí, việc hoàn tiền thực hiện ngoài hệ thống.</span>
          </label>
        ) : null}
        {error ? <p className="rounded-md border border-dt-red/40 bg-dt-red/10 px-3 py-2 text-[12px] text-red-200">{error}</p> : null}
      </div>
    </Modal>
  );
}
