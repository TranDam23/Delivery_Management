// Tạo báo cáo hàng hư hỏng, xác định người chịu trách nhiệm và thông báo (chỉ chạy phía máy chủ).

import { writeAuditLog } from "@/lib/audit";
import { looseDb } from "@/lib/correction-service";
import { DAMAGE_STAGE_LABEL, responsibleRoleFor, RESPONSIBLE_REASON, type DamageStage } from "@/lib/damage-rules";
import { notifyReturn } from "@/lib/return-service";

/** Shipper của chặng giao cuối (không tính tuyến hoàn) gần nhất của đơn. */
export async function lastMileShipperOf(orderId: string): Promise<string | null> {
  const { data } = await looseDb().from("shipment_legs").select("assigned_staff_id")
    .eq("order_id", orderId).eq("leg_type", "LAST_MILE").eq("is_return", false)
    .order("sequence_no", { ascending: false }).order("attempt_no", { ascending: false }).limit(1);
  return (data?.[0] as { assigned_staff_id: string | null } | undefined)?.assigned_staff_id ?? null;
}

/** Nhân viên kho ghi sự kiện nhập/xuất kho gần nhất của đơn. */
export async function latestWarehouseStaffOf(orderId: string): Promise<string | null> {
  const { data } = await looseDb().from("warehouse_events").select("performed_by")
    .eq("order_id", orderId).order("event_time", { ascending: false }).limit(1);
  return (data?.[0] as { performed_by: string | null } | undefined)?.performed_by ?? null;
}

/** Dữ liệu tạo một báo cáo hư hỏng. */
export interface CreateDamageReportInput {
  orderId: string;
  stage: DamageStage;
  reportedBy: string;
  description: string;
  imageUrls?: string[];
  shipmentLegId?: string | null;
  returnRequestId?: string | null;
  /** Người chịu trách nhiệm đã xác định; null nếu không xác định được. */
  responsibleUserId: string | null;
  request?: Parameters<typeof writeAuditLog>[0]["request"];
}

/** Kết quả tạo báo cáo. */
export type CreateDamageReportResult = { id: string } | { duplicate: true } | { error: string };

/**
 * Ghi báo cáo hư hỏng kèm người chịu trách nhiệm, báo điều phối viên/Admin và báo cho người bị đánh dấu.
 * Mỗi chặng chỉ có một báo cáo cho mỗi khâu; báo lại thì trả { duplicate: true }.
 */
export async function createDamageReport(input: CreateDamageReportInput): Promise<CreateDamageReportResult> {
  const db = looseDb();
  const { data: order, error: orderError } = await db.from("orders")
    .select("tracking_code, pickup_warehouse_id, delivery_warehouse_id").eq("id", input.orderId).maybeSingle();
  if (orderError || !order) return { error: "Không tìm thấy đơn hàng." };
  const orderRow = order as { tracking_code: string; pickup_warehouse_id: string | null; delivery_warehouse_id: string | null };

  const role = input.responsibleUserId ? responsibleRoleFor(input.stage) : null;
  const note = input.responsibleUserId
    ? RESPONSIBLE_REASON[input.stage]
    : "Chưa xác định được người chịu trách nhiệm, cần điều phối viên xem xét.";
  const { data: created, error } = await db.from("damage_reports").insert({
    order_id: input.orderId,
    shipment_leg_id: input.shipmentLegId ?? null,
    return_request_id: input.returnRequestId ?? null,
    stage: input.stage,
    reported_by: input.reportedBy,
    description: input.description,
    image_urls: input.imageUrls ?? [],
    responsible_user_id: input.responsibleUserId,
    responsible_role: role,
    responsible_note: note,
  }).select("id").single();
  if (error || !created) {
    if (error?.code === "23505") return { duplicate: true };
    console.error("Creating damage report failed", error?.message);
    return { error: "Không ghi nhận được báo cáo hư hỏng." };
  }
  const reportId = (created as { id: string }).id;

  await notifyReturn({
    orderId: input.orderId,
    staffWarehouseIds: [orderRow.delivery_warehouse_id, orderRow.pickup_warehouse_id],
    title: "Hàng hư hỏng cần xử lý",
    message: `Đơn ${orderRow.tracking_code}: ${DAMAGE_STAGE_LABEL[input.stage]}. ${input.description}`,
  });
  if (input.responsibleUserId && input.responsibleUserId !== input.reportedBy) {
    await notifyReturn({
      orderId: input.orderId,
      userIds: [input.responsibleUserId],
      title: "Bạn được ghi nhận chịu trách nhiệm hàng hư hỏng",
      message: `Đơn ${orderRow.tracking_code}: ${note}. Điều phối viên sẽ xem xét và kết luận.`,
    });
  }
  await writeAuditLog({
    userId: input.reportedBy, action: "DAMAGE_REPORTED", entityType: "damage_reports", entityId: reportId,
    newData: { orderId: input.orderId, stage: input.stage, responsibleUserId: input.responsibleUserId, description: input.description },
    request: input.request,
  });
  return { id: reportId };
}
