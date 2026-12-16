// API /api/orders/[id]/invoice: Lấy dữ liệu hóa đơn.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getAuthFromRequest } from "@/lib/auth";
import { ok, fail } from "@/lib/api-response";
import { checkOrderViewAccess } from "@/lib/order-access";
import { loadInvoice } from "@/lib/invoice";
import { isMailConfigured } from "@/lib/mailer";

/** Tham số trên đường dẫn API. */
interface RouteParams {
  params: Promise<{ id: string }>;
}

/** GET /api/orders/:id/invoice — dữ liệu hóa đơn để hiển thị và in. Shipper và nhân viên kho không xem hóa đơn. */
export async function GET(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (auth.roleCode !== RoleCode.CUSTOMER && auth.roleCode !== RoleCode.DISPATCHER && auth.roleCode !== RoleCode.ADMIN) {
    return fail("Forbidden", 403);
  }

  const parsedOrderId = z.string().uuid().safeParse((await params).id);
  if (!parsedOrderId.success) return fail("Mã đơn hàng không hợp lệ.", 400);
  const orderId = parsedOrderId.data.toLowerCase();
  const supabase = getSupabaseServiceClient();

  const access = await checkOrderViewAccess(supabase, auth, orderId);
  if (!access.allowed) return fail(access.error, access.status);

  try {
    const invoice = await loadInvoice(supabase, orderId);
    if (!invoice) return fail("Không tìm thấy đơn hàng.", 404);
    return ok({ invoice, emailEnabled: isMailConfigured() });
  } catch (error) {
    console.error("Loading invoice failed", { orderId, error });
    return fail("Không thể tải hóa đơn.", 500);
  }
}
