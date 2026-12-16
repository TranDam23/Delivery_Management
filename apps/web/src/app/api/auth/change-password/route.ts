// API /api/auth/change-password: Đổi mật khẩu khi đang đăng nhập.

import type { NextRequest } from "next/server";
import { changePasswordController } from "@/controllers/change-password.controller";

/** Đổi mật khẩu khi đang đăng nhập. */
export async function POST(request: NextRequest) {
  return changePasswordController(request);
}
