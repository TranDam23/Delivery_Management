// API /api/internal/integrity/check: Kiểm tra toàn vẹn một đơn khi database báo có thay đổi.

import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { fail, ok } from "@/lib/api-response";
import { checkOrderChange } from "@/lib/realtime-integrity";

/** Thời gian chạy tối đa của API (giây). */
export const maxDuration = 60;

/** Kiểm tra dữ liệu gửi lên. */
const bodySchema = z.object({
  orderId: z.string().uuid(),
  observed: z.record(z.unknown()).nullable().optional(),
}).strict();

/** Kiểm tra khóa bí mật của tác vụ nội bộ. */
function hasSecret(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const provided = request.headers.get("x-cron-secret");
  if (!secret || !provided) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(secret);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** POST /api/internal/integrity/check — chương trình nghe thay đổi gọi để đối chiếu ngay một đơn. */
export async function POST(request: NextRequest) {
  if (!hasSecret(request)) return fail("Unauthorized", 401);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("Dữ liệu không hợp lệ.", 400);
  try {
    return ok(await checkOrderChange(parsed.data.orderId, parsed.data.observed ?? null));
  } catch (error) {
    console.error("Realtime integrity check failed", { orderId: parsed.data.orderId, message: error instanceof Error ? error.message : "unknown" });
    return fail("Không đối chiếu được đơn.", 500);
  }
}
