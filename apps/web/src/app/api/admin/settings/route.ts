// API /api/admin/settings: Đọc cài đặt hệ thống.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getLastAlertScanAt } from "@/lib/alert-scanner";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest } from "@/lib/auth";
import { isMailConfigured } from "@/lib/mailer";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { SETTING_DEFINITIONS, findSettingDefinition, validateSettingValue } from "@/lib/system-settings";

/** Trạng thái hoạt động của hệ thống: kết nối cơ sở dữ liệu, lần quét cảnh báo, cảnh báo đang mở và các dịch vụ tích hợp đã cấu hình. */
async function loadSystemStatus() {
  const db = getSupabaseServiceClient();
  const started = Date.now();
  const { error: pingError } = await db.from("system_settings").select("id").limit(1);
  const databaseLatencyMs = Date.now() - started;
  const { count: openAlerts } = await db.from("alerts").select("id", { count: "exact", head: true }).in("status", ["open", "acknowledged"]);
  return {
    checkedAt: new Date().toISOString(),
    database: { ok: !pingError, latencyMs: databaseLatencyMs, error: pingError ? pingError.message : null },
    lastAlertScanAt: await getLastAlertScanAt().catch(() => null),
    openAlerts: openAlerts ?? 0,
    integrations: {
      mail: isMailConfigured(),
      imageStorage: Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET),
      blockchainConfigured: Boolean(process.env.POLYGON_AMOY_RPC_URL && process.env.BLOCKCHAIN_PRIVATE_KEY && process.env.NEXT_PUBLIC_DELIVERY_CONTRACT_ADDRESS),
      blockchainWriteEnabled: process.env.BLOCKCHAIN_WRITE_ENABLED === "true",
      scheduledScan: Boolean(process.env.CRON_SECRET),
      appUrl: Boolean(process.env.NEXT_PUBLIC_APP_URL),
    },
  };
}

/** GET /api/admin/settings — danh sách thông số cấu hình chung kèm giá trị hiện tại và trạng thái hệ thống (chỉ Admin). */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);

  const db = getSupabaseServiceClient();
  const { data, error } = await db.from("system_settings").select("key, value, updated_at").in("key", SETTING_DEFINITIONS.map((definition) => definition.key));
  if (error) return fail(error.message, 500);
  const byKey = new Map((data ?? []).map((row) => [row.key, row]));
  /** Ghép định nghĩa cài đặt với giá trị hiện tại. */
  const settings = SETTING_DEFINITIONS.map((definition) => {
    const row = byKey.get(definition.key);
    const stored = Number(row?.value);
    const hasValue = row !== undefined && row.value !== null && Number.isFinite(stored);
    return { ...definition, value: hasValue ? stored : definition.fallback, isDefault: !hasValue, updatedAt: row?.updated_at ?? null };
  });
  return ok({ settings, status: await loadSystemStatus() });
}

/** Kiểm tra dữ liệu cập nhật. */
const patchSchema = z.object({ key: z.string().min(1).max(100), value: z.number() });

/** PATCH /api/admin/settings — Admin đổi một thông số. Chỉ nhận các khóa nằm trong danh sách cho phép; ghi nhật ký thao tác. */
export async function PATCH(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.ADMIN) return fail("Forbidden", 403);
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Dữ liệu không hợp lệ", 400);
  const definition = findSettingDefinition(parsed.data.key);
  if (!definition) return fail("Thông số này không được phép chỉnh trên giao diện", 400);
  const problem = validateSettingValue(definition, parsed.data.value);
  if (problem) return fail(problem, 400);

  const db = getSupabaseServiceClient();
  const { data: existing, error: readError } = await db.from("system_settings").select("id, value").eq("key", definition.key).maybeSingle();
  if (readError) return fail(readError.message, 500);
  const value = String(parsed.data.value);
  let settingId = existing?.id ?? null;
  if (existing) {
    const { error: updateError } = await db.from("system_settings").update({ value, updated_at: new Date().toISOString() }).eq("id", existing.id);
    if (updateError) return fail(updateError.message, 500);
  } else {
    const { data: inserted, error: insertError } = await db.from("system_settings").insert({ key: definition.key, value, description: definition.description }).select("id").single();
    if (insertError) return fail(insertError.message, 500);
    settingId = inserted.id;
  }

  await writeAuditLog({
    userId: auth.userId,
    action: "SYSTEM_SETTING_CHANGED",
    entityType: "system_setting",
    entityId: settingId as string,
    oldData: { key: definition.key, value: existing?.value ?? null },
    newData: { key: definition.key, value },
    request,
  });
  return ok({ key: definition.key, value: parsed.data.value });
}
