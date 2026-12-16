// API /api/users/me: Hồ sơ của tôi.

import type { NextRequest } from "next/server";
import { userProfileController } from "@/controllers/user-profile.controller";
import { updateUserProfileController } from "@/controllers/update-user-profile.controller";

/** Hồ sơ của tôi. */
export async function GET(request: NextRequest) {
  return userProfileController(request);
}

/** Sửa hồ sơ của tôi. */
export async function PATCH(request: NextRequest) {
  return updateUserProfileController(request);
}
