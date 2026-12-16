// API /api/auth/login: Đăng nhập và cấp token.

import type { NextRequest } from "next/server";
import { loginController } from "@/controllers/auth.controller";
import { validateLoginInput } from "@/validations/auth.validation";
import { takePublicLookupSlot } from "@/lib/public-lookup-limit";
import { fail } from "@/lib/api-response";

/** POST /api/auth/login — giới hạn số lần thử theo địa chỉ IP và theo email để chống dò mật khẩu. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const validation = validateLoginInput(body);
  if (!validation.success) return fail(validation.error, 400);

  let slot: Awaited<ReturnType<typeof takePublicLookupSlot>>;
  try {
    slot = await takePublicLookupSlot(request, {
      scope: "login",
      limit: 20,
      windowSeconds: 600,
      subject: validation.data.email,
    });
  } catch {
    return fail("Dịch vụ đăng nhập tạm thời chưa sẵn sàng.", 503);
  }
  if (slot === "unavailable") return fail("Dịch vụ đăng nhập tạm thời chưa sẵn sàng.", 503);
  if (slot === "limited") return fail("Bạn đã thử đăng nhập quá nhiều lần. Vui lòng thử lại sau ít phút.", 429);

  return loginController(validation.data);
}
