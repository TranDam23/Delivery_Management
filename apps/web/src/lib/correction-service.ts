// Nghiệp vụ điều chỉnh dữ liệu: yêu cầu, duyệt, từ chối.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { BlockchainEventType, OrderStatusCode, PackageCondition, RoleCode, type AuthTokenPayload } from "@delivery/shared";
import { writeAuditLog } from "@/lib/audit";
import { queueBlockchainEvent } from "@/lib/blockchain/queue-event";
import {
  assessCorrectionRisk,
  CORRECTION_FIELDS,
  requiresSecondApproval,
  type CorrectionCategory,
  type CorrectionTable,
} from "@/lib/data-corrections";
import { checkOrderViewAccess } from "@/lib/order-access";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Các bảng điều chỉnh/sự cố mới chưa có trong kiểu cơ sở dữ liệu sinh tự động nên dùng client không gắn kiểu. */
export function looseDb(): SupabaseClient {
  return getSupabaseServiceClient() as unknown as SupabaseClient;
}

/** Lỗi nghiệp vụ kèm mã HTTP. */
export interface ServiceFailure { error: string; status: number }
/** Kiểm tra kết quả có phải lỗi. */
export const isFailure = (value: unknown): value is ServiceFailure => typeof value === "object" && value !== null && "error" in value && "status" in value;

/** Bảng đổi mã lỗi database sang thông báo tiếng Việt. */
const RPC_ERRORS: Array<[string, string, number]> = [
  ["CORRECTION_EMPTY", "Chưa chọn nội dung cần điều chỉnh.", 400],
  ["CORRECTION_TABLE_NOT_ALLOWED", "Bảng dữ liệu này không được phép điều chỉnh.", 400],
  ["CORRECTION_COLUMN_NOT_ALLOWED", "Trường dữ liệu này không được phép điều chỉnh.", 400],
  ["CORRECTION_TARGET_NOT_FOUND", "Không tìm thấy bản ghi cần điều chỉnh.", 404],
  ["CORRECTION_TARGET_ORDER_MISMATCH", "Bản ghi không thuộc đơn hàng đã chọn.", 400],
  ["CORRECTION_STATUS_NOT_FOUND", "Trạng thái đơn không hợp lệ.", 400],
  ["CORRECTION_NOT_FOUND", "Không tìm thấy yêu cầu điều chỉnh.", 404],
  ["CORRECTION_NOT_PENDING", "Yêu cầu điều chỉnh đã được xử lý.", 409],
  ["SECOND_APPROVER_REQUIRED", "Điều chỉnh này cần một Admin khác duyệt.", 409],
  ["CORRECTION_REJECT_NOTE_REQUIRED", "Từ chối phải kèm lý do.", 400],
];

/** Đổi lỗi database thành thông báo dễ hiểu. */
export function friendlyRpcError(message: string): ServiceFailure | null {
  for (const [code, text, status] of RPC_ERRORS) if (message.includes(code)) return { error: text, status };
  return null;
}

/** Kiểm tra giá trị người dùng nhập đúng kiểu cho từng trường; trả thông báo lỗi hoặc null. */
export function validateChanges(table: CorrectionTable, changes: Record<string, unknown>): string | null {
  const fields = CORRECTION_FIELDS[table];
  const keys = Object.keys(changes);
  if (keys.length === 0) return "Chưa chọn nội dung cần điều chỉnh.";
  for (const key of keys) {
    const field = fields[key];
    if (!field) return `Trường "${key}" không được phép điều chỉnh.`;
    const value = changes[key];
    if (field.kind === "number") {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000_000_000) return `"${field.label}" phải là số không âm hợp lệ.`;
    } else if (field.kind === "status") {
      if (typeof value !== "string" || !(Object.values(OrderStatusCode) as string[]).includes(value)) return `"${field.label}" không hợp lệ.`;
    } else if (field.kind === "condition") {
      if (typeof value !== "string" || !(Object.values(PackageCondition) as string[]).includes(value)) return `"${field.label}" không hợp lệ.`;
    } else if (field.kind === "datetime") {
      if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return `"${field.label}" không phải thời điểm hợp lệ.`;
    } else if (typeof value !== "string") {
      return `"${field.label}" phải là văn bản.`;
    }
  }
  return null;
}

/** Đọc giá trị hiện tại của bản ghi sắp sửa. */
async function currentValues(db: SupabaseClient, table: CorrectionTable, targetId: string, keys: string[]): Promise<Record<string, unknown> | null> {
  if (table === "orders") {
    const { data } = await db.from("orders").select("cod_amount, total_fee, order_statuses(code)").eq("id", targetId).maybeSingle();
    if (!data) return null;
    const status = Array.isArray(data.order_statuses) ? data.order_statuses[0] : data.order_statuses;
    return { status_code: status?.code ?? null, cod_amount: Number(data.cod_amount), total_fee: Number(data.total_fee) };
  }
  const columns = keys.join(", ");
  const { data } = await db.from(table).select(columns).eq("id", targetId).maybeSingle();
  return (data as unknown as Record<string, unknown> | null) ?? null;
}

/** Đếm số ADMIN khác đang hoạt động, để biết có người duyệt thứ hai không. */
async function otherActiveAdminCount(db: SupabaseClient, exceptUserId: string): Promise<number> {
  const { data: role } = await db.from("roles").select("id").eq("code", RoleCode.ADMIN).maybeSingle();
  if (!role) return 0;
  const { count } = await db.from("users").select("id", { count: "exact", head: true }).eq("role_id", role.id).eq("status", "active").neq("id", exceptUserId);
  return count ?? 0;
}

/** Kết quả áp dụng điều chỉnh. */
interface ApplyResult {
  order_id: string;
  target_table: CorrectionTable;
  target_id: string;
  old_values: Record<string, unknown>;
  new_values: Record<string, unknown>;
  category: CorrectionCategory;
  reason: string;
  requested_by: string;
}

/** Sau khi điều chỉnh được áp dụng: ghi mốc lên Blockchain (không chặn nghiệp vụ nếu ghi chain tắt hoặc lỗi), ghi audit và báo người yêu cầu. */
async function afterApplied(db: SupabaseClient, correctionId: string, result: ApplyResult, reviewerId: string, request: NextRequest | undefined): Promise<{ chainStatus: string }> {
  const { data: order } = await db.from("orders").select("tracking_code").eq("id", result.order_id).maybeSingle();
  let chainStatus = "skipped";
  if (order) {
    const queued = await queueBlockchainEvent({
      orderId: result.order_id,
      trackingCode: order.tracking_code,
      eventType: BlockchainEventType.DATA_CORRECTED,
      performedBy: reviewerId,
      payload: {
        correctionId,
        targetTable: result.target_table,
        targetId: result.target_id,
        fields: Object.keys(result.new_values),
        oldValues: result.old_values,
        newValues: result.new_values,
        category: result.category,
        reason: result.reason,
        requestedBy: result.requested_by,
        approvedBy: reviewerId,
      },
    });
    chainStatus = queued.status;
    if (queued.status === "queued") await db.from("data_corrections").update({ chain_event_id: queued.eventId }).eq("id", correctionId);
  }
  await writeAuditLog({
    userId: reviewerId, action: "DATA_CORRECTION_APPLIED", entityType: "data_correction", entityId: correctionId,
    oldData: result.old_values, newData: { table: result.target_table, targetId: result.target_id, values: result.new_values, category: result.category, reason: result.reason }, request,
  });
  if (result.requested_by !== reviewerId) {
    await db.from("notifications").insert({
      user_id: result.requested_by, order_id: result.order_id, type: "delivery_abnormal",
      title: "Yêu cầu điều chỉnh dữ liệu đã được duyệt", message: "Yêu cầu điều chỉnh dữ liệu của bạn đã được duyệt và áp dụng.",
    });
  }
  return { chainStatus };
}

/** Dữ liệu của yêu cầu điều chỉnh. */
export interface RequestCorrectionInput {
  orderId: string;
  targetTable: CorrectionTable;
  targetId: string;
  changes: Record<string, string | number>;
  category: CorrectionCategory;
  reason: string;
}

/** Tạo yêu cầu điều chỉnh, áp dụng ngay nếu không cần duyệt. */
export async function requestCorrection(
  auth: AuthTokenPayload,
  input: RequestCorrectionInput,
  request?: NextRequest,
): Promise<{ id: string; status: "pending" | "applied"; singleAdminOverride: boolean; chainStatus: string | null; reasons: string[] } | ServiceFailure> {
  if (auth.roleCode !== RoleCode.ADMIN && auth.roleCode !== RoleCode.DISPATCHER) return { error: "Forbidden", status: 403 };
  const invalid = validateChanges(input.targetTable, input.changes);
  if (invalid) return { error: invalid, status: 400 };
  const db = looseDb();

  const access = await checkOrderViewAccess(getSupabaseServiceClient(), auth, input.orderId);
  if (!access.allowed) return { error: access.error, status: access.status };

  const keys = Object.keys(input.changes);
  const old = await currentValues(db, input.targetTable, input.targetId, keys);
  if (!old) return { error: "Không tìm thấy bản ghi cần điều chỉnh.", status: 404 };
  /** Cho biết giá trị mới có trùng giá trị cũ không. */
  const unchanged = keys.every((key) => String(old[key] ?? "") === String(input.changes[key]));
  if (unchanged) return { error: "Giá trị mới giống giá trị hiện tại, không có gì để điều chỉnh.", status: 409 };

  const risk = assessCorrectionRisk(input.targetTable, input.changes, old);
  const needSecond = requiresSecondApproval(auth.roleCode, risk);
  const { data: id, error } = await db.rpc("request_data_correction", {
    p_actor: auth.userId, p_order: input.orderId, p_table: input.targetTable, p_target: input.targetId,
    p_changes: input.changes, p_category: input.category, p_reason: input.reason, p_requires_second: needSecond,
  });
  if (error) {
    const friendly = friendlyRpcError(error.message);
    if (friendly) return friendly;
    console.error("request_data_correction failed", { code: error.code, message: error.message });
    return { error: "Không tạo được yêu cầu điều chỉnh.", status: 500 };
  }
  const correctionId = id as string;
  await writeAuditLog({ userId: auth.userId, action: "DATA_CORRECTION_REQUESTED", entityType: "data_correction", entityId: correctionId, newData: { table: input.targetTable, changes: input.changes, category: input.category, reason: input.reason, requiresSecondApproval: needSecond, risk: risk.reasons }, request });

  if (auth.roleCode === RoleCode.ADMIN) {
    const hasOtherAdmin = needSecond ? (await otherActiveAdminCount(db, auth.userId)) > 0 : false;
    if (!needSecond || !hasOtherAdmin) {
      const applied = await approveCorrection(auth, correctionId, needSecond ? "Tự duyệt: hệ thống chỉ có một Admin đang hoạt động." : undefined, request);
      if (isFailure(applied)) return applied;
      return { id: correctionId, status: "applied", singleAdminOverride: applied.singleAdminOverride, chainStatus: applied.chainStatus, reasons: risk.reasons };
    }
  }
  return { id: correctionId, status: "pending", singleAdminOverride: false, chainStatus: null, reasons: risk.reasons };
}

/** Duyệt và áp dụng một yêu cầu điều chỉnh. */
export async function approveCorrection(
  auth: AuthTokenPayload,
  correctionId: string,
  note: string | undefined,
  request?: NextRequest,
): Promise<{ applied: true; singleAdminOverride: boolean; chainStatus: string } | ServiceFailure> {
  if (auth.roleCode !== RoleCode.ADMIN) return { error: "Forbidden", status: 403 };
  const db = looseDb();
  const { data: correction, error: readError } = await db.from("data_corrections").select("requested_by, requires_second_approval, status").eq("id", correctionId).maybeSingle();
  if (readError) return { error: "Không đọc được yêu cầu điều chỉnh.", status: 500 };
  if (!correction) return { error: "Không tìm thấy yêu cầu điều chỉnh.", status: 404 };
  if (correction.status !== "pending") return { error: "Yêu cầu điều chỉnh đã được xử lý.", status: 409 };

  // Tự duyệt yêu cầu của chính mình chỉ được khi hệ thống không còn Admin nào khác đang hoạt động.
  const selfReview = correction.requires_second_approval && correction.requested_by === auth.userId;
  if (selfReview && (await otherActiveAdminCount(db, auth.userId)) > 0) {
    return { error: "Điều chỉnh này cần một Admin khác duyệt.", status: 409 };
  }
  const { data, error } = await db.rpc("approve_data_correction", { p_id: correctionId, p_reviewer: auth.userId, p_note: note ?? "", p_override: selfReview });
  if (error) {
    const friendly = friendlyRpcError(error.message);
    if (friendly) return friendly;
    console.error("approve_data_correction failed", { code: error.code, message: error.message });
    return { error: "Không áp dụng được điều chỉnh.", status: 500 };
  }
  const { chainStatus } = await afterApplied(db, correctionId, data as ApplyResult, auth.userId, request);
  return { applied: true, singleAdminOverride: selfReview, chainStatus };
}

/** Từ chối một yêu cầu điều chỉnh. */
export async function rejectCorrection(auth: AuthTokenPayload, correctionId: string, note: string, request?: NextRequest): Promise<{ rejected: true } | ServiceFailure> {
  if (auth.roleCode !== RoleCode.ADMIN) return { error: "Forbidden", status: 403 };
  const db = looseDb();
  const { data: correction } = await db.from("data_corrections").select("requested_by, order_id").eq("id", correctionId).maybeSingle();
  const { error } = await db.rpc("reject_data_correction", { p_id: correctionId, p_reviewer: auth.userId, p_note: note });
  if (error) {
    const friendly = friendlyRpcError(error.message);
    if (friendly) return friendly;
    console.error("reject_data_correction failed", { code: error.code, message: error.message });
    return { error: "Không từ chối được yêu cầu.", status: 500 };
  }
  await writeAuditLog({ userId: auth.userId, action: "DATA_CORRECTION_REJECTED", entityType: "data_correction", entityId: correctionId, newData: { note }, request });
  if (correction && correction.requested_by !== auth.userId) {
    await db.from("notifications").insert({
      user_id: correction.requested_by, order_id: correction.order_id, type: "delivery_abnormal",
      title: "Yêu cầu điều chỉnh dữ liệu bị từ chối", message: `Yêu cầu điều chỉnh dữ liệu của bạn bị từ chối: ${note}`,
    });
  }
  return { rejected: true };
}
