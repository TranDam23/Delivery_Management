// Màn hình cài đặt hệ thống.

"use client";

import { CheckCircle2, RefreshCw, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardLabel } from "@/components/ui/card";
import { TextField } from "@/components/ui/field";
import { apiFetch } from "@/lib/api-client";
import { formatDateTime } from "@/lib/order-ui";
import type { SettingDefinition } from "@/lib/system-settings";

interface SettingRow extends SettingDefinition {
  value: number;
  isDefault: boolean;
  updatedAt: string | null;
}

interface SystemStatus {
  checkedAt: string;
  database: { ok: boolean; latencyMs: number; error: string | null };
  lastAlertScanAt: string | null;
  openAlerts: number;
  integrations: {
    mail: boolean;
    imageStorage: boolean;
    blockchainConfigured: boolean;
    blockchainWriteEnabled: boolean;
    scheduledScan: boolean;
    appUrl: boolean;
  };
}

interface SettingsPayload { settings: SettingRow[]; status: SystemStatus }

const GROUPS: SettingDefinition["group"][] = ["Giao hàng", "Cảnh báo", "COD"];

/** Dòng trạng thái của một dịch vụ. */
function StatusLine({ ok, label, detail }: { ok: boolean; label: string; detail: string }): React.JSX.Element {
  return (
    <li className="flex items-start gap-2 py-2 text-[12px]">
      {ok ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-dt-green" /> : <XCircle size={15} className="mt-0.5 shrink-0 text-red-300" />}
      <div>
        <p className="font-medium">{label}</p>
        <p className="text-dt-muted">{detail}</p>
      </div>
    </li>
  );
}

/** Admin: cấu hình các thông số vận hành chung và theo dõi trạng thái hoạt động của hệ thống. */
export function SystemSettingsPage(): React.JSX.Element {
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /** Tải dữ liệu của màn hình từ API. */
  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const payload = await apiFetch<SettingsPayload>("/api/admin/settings");
      setData(payload);
      setDrafts(Object.fromEntries(payload.settings.map((setting) => [setting.key, String(setting.value)])));
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không tải được cấu hình hệ thống");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /** Lưu thay đổi. */
  async function save(setting: SettingRow): Promise<void> {
    const text = (drafts[setting.key] ?? "").trim().replace(",", ".");
    const value = Number(text);
    if (text === "" || !Number.isFinite(value)) { setError(`"${setting.label}" phải là một số.`); setNotice(null); return; }
    setSavingKey(setting.key);
    setError(null);
    setNotice(null);
    try {
      await apiFetch("/api/admin/settings", { method: "PATCH", body: JSON.stringify({ key: setting.key, value }) });
      setNotice(`Đã lưu "${setting.label}".`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không lưu được thông số");
    } finally {
      setSavingKey(null);
    }
  }

  const status = data?.status;

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-6 md:px-8 md:py-8">
      <PageHeader
        heading="Cấu hình hệ thống"
        subtitle="Thông số vận hành chung và trạng thái hoạt động của hệ thống."
        action={<Button variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? "animate-spin" : undefined} /> Làm mới</Button>}
      />
      {error ? <p role="alert" className="mt-4 rounded-dt border border-dt-red/40 bg-dt-red/10 px-4 py-3 text-[12px] text-red-200">{error}</p> : null}
      {notice ? <p role="status" className="mt-4 rounded-dt border border-dt-green/30 bg-dt-green/10 px-4 py-3 text-[12px] text-dt-green">{notice}</p> : null}

      <Card className="mt-5">
        <CardLabel>Trạng thái hoạt động</CardLabel>
        {!status ? <p className="text-[12px] text-dt-muted">{loading ? "Đang tải..." : "Chưa có dữ liệu."}</p> : (
          <>
            <ul className="divide-y divide-dt-border/70">
              <StatusLine ok={status.database.ok} label="Cơ sở dữ liệu" detail={status.database.ok ? `Kết nối bình thường, phản hồi ${status.database.latencyMs} ms.` : `Không kết nối được: ${status.database.error ?? "lỗi không xác định"}`} />
              <StatusLine ok={status.lastAlertScanAt !== null} label="Quét cảnh báo vận hành" detail={status.lastAlertScanAt ? `Lần quét gần nhất ${formatDateTime(status.lastAlertScanAt)}; đang có ${status.openAlerts} cảnh báo chưa xử lý.` : "Chưa có lần quét nào."} />
              <StatusLine ok={status.integrations.scheduledScan} label="Quét cảnh báo định kỳ" detail={status.integrations.scheduledScan ? "Đã cấu hình CRON_SECRET, lịch quét tự động có thể gọi API." : "Chưa cấu hình CRON_SECRET: chỉ quét khi có người mở trang Cảnh báo."} />
              <StatusLine ok={status.integrations.mail} label="Gửi email (SMTP)" detail={status.integrations.mail ? "Đã cấu hình, có thể gửi OTP và hóa đơn qua email." : "Chưa cấu hình SMTP: không gửi được email OTP và hóa đơn."} />
              <StatusLine ok={status.integrations.imageStorage} label="Lưu ảnh minh chứng" detail={status.integrations.imageStorage ? "Đã cấu hình dịch vụ lưu ảnh." : "Chưa cấu hình dịch vụ lưu ảnh: không tải được ảnh giao hàng."} />
              <StatusLine ok={status.integrations.blockchainConfigured} label="Kết nối Blockchain" detail={status.integrations.blockchainConfigured ? `Đã cấu hình mạng, ví và hợp đồng. Ghi lên chuỗi: ${status.integrations.blockchainWriteEnabled ? "đang bật" : "đang tắt"}.` : "Chưa đủ cấu hình Blockchain (RPC, ví hoặc địa chỉ hợp đồng)."} />
              <StatusLine ok={status.integrations.appUrl} label="Địa chỉ ứng dụng" detail={status.integrations.appUrl ? "Đã cấu hình NEXT_PUBLIC_APP_URL, mã QR tạo được." : "Chưa cấu hình NEXT_PUBLIC_APP_URL: không tạo được mã QR cho đơn."} />
            </ul>
            <p className="mt-2 text-[10px] text-dt-muted">Kiểm tra lúc {formatDateTime(status.checkedAt)}. Các thông tin xác thực (mật khẩu, khóa) không bao giờ được hiển thị ở đây.</p>
          </>
        )}
      </Card>

      {GROUPS.map((group) => (
        <Card key={group} className="mt-5">
          <CardLabel>{group}</CardLabel>
          <div className="divide-y divide-dt-border/70">
            {(data?.settings ?? []).filter((setting) => setting.group === group).map((setting) => {
              const changed = (drafts[setting.key] ?? "") !== String(setting.value);
              return (
                <div key={setting.key} className="grid gap-3 py-4 md:grid-cols-[1fr_220px_auto] md:items-end">
                  <div>
                    <p className="text-sm font-semibold">{setting.label}</p>
                    <p className="mt-1 text-[11px] leading-5 text-dt-muted">{setting.description}</p>
                    <p className="mt-1 text-[10px] text-dt-muted">
                      {setting.isDefault ? `Đang dùng giá trị mặc định (${setting.fallback} ${setting.unit}).` : `Cập nhật ${setting.updatedAt ? formatDateTime(setting.updatedAt) : ""}.`} Cho phép {setting.min.toLocaleString("vi-VN")}–{setting.max.toLocaleString("vi-VN")} {setting.unit}.
                    </p>
                  </div>
                  <TextField
                    label={`Giá trị (${setting.unit})`}
                    inputMode="decimal"
                    value={drafts[setting.key] ?? ""}
                    onChange={(event) => setDrafts((current) => ({ ...current, [setting.key]: event.target.value }))}
                  />
                  <Button disabled={!changed || savingKey === setting.key} onClick={() => void save(setting)}>{savingKey === setting.key ? "Đang lưu..." : "Lưu"}</Button>
                </div>
              );
            })}
          </div>
        </Card>
      ))}
      <p className="mt-4 text-[11px] text-dt-muted">Thay đổi có hiệu lực ở lần xử lý kế tiếp, không cần khởi động lại hệ thống. Mọi thay đổi được ghi vào nhật ký thao tác.</p>
    </div>
  );
}
