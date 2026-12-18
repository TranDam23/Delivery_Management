// Ghi việc phân công một shipper vào chặng (dùng chung cho phân công tay và phân công tự động).

import { OrderStatusCode, ShipmentLegStatusCode, ShipmentLegType } from "@delivery/shared";
import { friendlyCapacityError } from "@/lib/shipper-capacity";
import { ExceptionType } from "@/lib/shipment-exceptions";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Chặng cần ghi phân công. */
export interface LegToAssign {
  id: string;
  order_id: string;
  leg_type: string;
  status: string;
  attempt_no: number | null;
  is_return: boolean | null;
  assigned_staff_id: string | null;
}

/** Kết quả ghi phân công. */
export type AssignLegResult =
  | { ok: true; leg: Record<string, unknown> }
  | { ok: false; status: number; error: string; capacityReached?: boolean };

/**
 * Cập nhật chặng, bản ghi giao nhận và trạng thái đơn sau khi đã kiểm tra mọi điều kiện.
 * Đổi shipper của chặng đã có người phụ trách được ghi thành ngoại lệ vận chuyển.
 */
export async function writeLegAssignment(input: {
  leg: LegToAssign;
  staffId: string;
  assignedBy: string;
  reason?: string;
}): Promise<AssignLegResult> {
  const { leg, staffId, assignedBy } = input;
  const supabase = getSupabaseServiceClient();
  const previousStaffId = leg.assigned_staff_id;
  const now = new Date().toISOString();

  const nextAttemptNo = leg.status === ShipmentLegStatusCode.FAILED
    ? Math.max(1, Number(leg.attempt_no ?? 1) + 1)
    : Math.max(1, Number(leg.attempt_no ?? 1));
  const { data: updatedLeg, error: updateError } = await supabase
    .from("shipment_legs")
    .update({
      assigned_staff_id: staffId,
      assigned_by: assignedBy,
      assigned_at: now,
      status: ShipmentLegStatusCode.ASSIGNED,
      attempt_no: nextAttemptNo,
      ...(leg.status === ShipmentLegStatusCode.FAILED ? { started_at: null, completed_at: null } : {}),
    })
    .eq("id", leg.id)
    .select("*")
    .single();
  if (updateError) {
    const friendly = friendlyCapacityError(updateError.message);
    if (friendly) return { ok: false, status: 409, error: friendly, capacityReached: updateError.message.includes("SHIPPER_DAILY_LIMIT_REACHED") };
    return { ok: false, status: 500, error: updateError.message };
  }

  if (previousStaffId && previousStaffId !== staffId) {
    const reason = input.reason && input.reason.length >= 3 ? input.reason : "Phân công lại (không ghi lý do)";
    const { error: exceptionError } = await supabase.from("shipment_exceptions").insert({
      order_id: leg.order_id,
      shipment_leg_id: leg.id,
      exception_type: ExceptionType.REASSIGNED,
      reason,
      details: { from_staff_id: previousStaffId, to_staff_id: staffId, leg_type: leg.leg_type },
      created_by: assignedBy,
    });
    if (exceptionError) console.error("Không ghi được nhật ký phân công lại", exceptionError.message);
  }

  const { data: existingDelivery, error: existingDeliveryError } = await supabase
    .from("deliveries").select("id").eq("shipment_leg_id", leg.id).maybeSingle();
  if (existingDeliveryError) return { ok: false, status: 500, error: existingDeliveryError.message };
  if (existingDelivery) {
    const { error } = await supabase.from("deliveries")
      .update({ delivery_staff_id: staffId, assigned_by: assignedBy, assigned_at: now })
      .eq("id", existingDelivery.id);
    if (error) return { ok: false, status: 500, error: error.message };
  } else {
    const { error } = await supabase.from("deliveries").insert({
      order_id: leg.order_id,
      shipment_leg_id: leg.id,
      delivery_staff_id: staffId,
      assigned_by: assignedBy,
      is_return: Boolean(leg.is_return),
    });
    if (error) return { ok: false, status: 500, error: error.message };
  }

  // Đơn chuyển sang ASSIGNED ngay khi chặng lấy hàng đã có shipper. Chặng TRANSFER do nhân viên kho xử lý nên không xét.
  const { data: orderLegs, error: orderLegsError } = await supabase
    .from("shipment_legs").select("leg_type, status, assigned_staff_id").eq("order_id", leg.order_id);
  if (orderLegsError) return { ok: false, status: 500, error: orderLegsError.message };
  const pickupLegAssigned = (orderLegs ?? []).some((item) =>
    item.leg_type === ShipmentLegType.PICKUP
      && item.status !== ShipmentLegStatusCode.CANCELLED
      && Boolean(item.assigned_staff_id));
  if (pickupLegAssigned) {
    const { data: assignedStatus } = await supabase.from("order_statuses").select("id").eq("code", OrderStatusCode.ASSIGNED).maybeSingle();
    const { data: assignableStatuses } = await supabase.from("order_statuses").select("id")
      .in("code", [OrderStatusCode.CREATED, OrderStatusCode.PENDING_ASSIGNMENT]);
    if (assignedStatus && assignableStatuses && assignableStatuses.length > 0) {
      await supabase.from("orders").update({ status_id: assignedStatus.id })
        .eq("id", leg.order_id).in("status_id", assignableStatuses.map((status) => status.id));
    }
  }
  return { ok: true, leg: updatedLeg as Record<string, unknown> };
}
