// API /api/orders/[id]/damage-report: Shipper báo hàng hư hỏng khi đang giữ hoặc sắp nhận hàng từ kho phát.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode, ShipmentLegStatusCode, ShipmentLegType } from "@delivery/shared";
import { fail, ok } from "@/lib/api-response";
import { getAuthFromRequest } from "@/lib/auth";
import { looseDb } from "@/lib/correction-service";
import { createDamageReport, latestWarehouseStaffOf } from "@/lib/damage-reports";
import { MAX_DAMAGE_IMAGES, MIN_DAMAGE_DESCRIPTION, stageForShipperReport } from "@/lib/damage-rules";

interface RouteParams { params: Promise<{ id: string }> }

const bodySchema = z.object({
  description: z.string().trim().min(MIN_DAMAGE_DESCRIPTION, `Mô tả hư hỏng tối thiểu ${MIN_DAMAGE_DESCRIPTION} ký tự`).max(1000),
  image_urls: z.array(z.string().url().startsWith("https://res.cloudinary.com/")).min(1, "Cần ít nhất một ảnh chứng minh").max(MAX_DAMAGE_IMAGES),
});

/**
 * POST — shipper của chặng giao cuối báo hàng hư hỏng.
 * Chưa nhận hàng từ kho (chưa ghi mốc bắt đầu giao): nhân viên kho gần nhất chịu trách nhiệm.
 * Đã nhận hàng: chính shipper đang giữ hàng chịu trách nhiệm.
 */
export async function POST(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.DELIVERY_STAFF) return fail("Chỉ nhân viên giao hàng được báo hàng hư hỏng tại bước giao.", 403);
  const parsedId = z.string().uuid().safeParse((await params).id);
  if (!parsedId.success) return fail("Mã đơn hàng không hợp lệ.", 400);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ.", 400);
  const orderId = parsedId.data;
  const db = looseDb();

  const { data: legs, error: legError } = await db.from("shipment_legs").select("id, is_return")
    .eq("order_id", orderId).eq("assigned_staff_id", auth.userId).eq("leg_type", ShipmentLegType.LAST_MILE)
    .eq("status", ShipmentLegStatusCode.IN_PROGRESS).order("attempt_no", { ascending: false }).limit(1);
  if (legError) {
    console.error("Loading leg for damage report failed", { orderId, message: legError.message });
    return fail("Không thể đọc chặng giao hàng.", 500);
  }
  const leg = legs?.[0] as { id: string; is_return: boolean } | undefined;
  if (!leg) return fail("Bạn chỉ báo hư hỏng được với đơn đang trong chặng giao của mình.", 403);
  if (leg.is_return) return fail("Đơn hoàn: hãy liên hệ điều phối viên để xử lý hàng hư hỏng.", 409);

  // Đã ghi mốc bắt đầu giao (nhận hàng từ kho) chưa.
  const { data: started, error: startedError } = await db.from("delivery_events")
    .select("id, deliveries!inner(shipment_leg_id), order_statuses!delivery_events_status_id_fkey!inner(code)")
    .eq("deliveries.shipment_leg_id", leg.id).eq("order_statuses.code", "DELIVERING").limit(1);
  if (startedError) {
    console.error("Checking delivery start failed", { orderId, message: startedError.message });
    return fail("Không thể xác định bạn đã nhận hàng chưa.", 500);
  }
  const stage = stageForShipperReport((started?.length ?? 0) > 0);
  const responsibleUserId = stage === "IN_DELIVERY" ? auth.userId : await latestWarehouseStaffOf(orderId);

  const result = await createDamageReport({
    orderId, stage, reportedBy: auth.userId, description: parsed.data.description, imageUrls: parsed.data.image_urls,
    shipmentLegId: leg.id, responsibleUserId, request,
  });
  if ("duplicate" in result) return fail("Bạn đã báo hư hỏng cho đơn này rồi.", 409);
  if ("error" in result) return fail(result.error, 500);
  return ok({ id: result.id, stage }, 201);
}
