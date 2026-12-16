// API /api/auth/refresh-token: Cấp access token mới từ refresh token.

import type { NextRequest } from "next/server";
import { refreshTokenController } from "@/controllers/refresh-token.controller";

/** Cấp access token mới từ refresh token. */
export async function POST(request: NextRequest) {
  return refreshTokenController(request);
}
