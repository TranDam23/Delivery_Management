// Băm mật khẩu, tạo và kiểm tra JWT đăng nhập.

import bcrypt from "bcryptjs";
import { createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import type { NextRequest } from "next/server";
import { normalizeRoleCode, type AuthTokenPayload } from "@delivery/shared";

// Dinh nghia goc nam o packages/shared de mobile dung chung. Re-export cho
// code cu trong apps/web van import tu day duoc.
export type { AuthTokenPayload };

/** Đọc khóa ký JWT; thiếu thì báo lỗi. */
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("Missing JWT_SECRET env var");
  return secret;
}

/** Băm mật khẩu bằng bcrypt. */
export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, 10);
}

/** So mật khẩu nhập vào với bản băm. */
export async function verifyPassword(
  plainPassword: string,
  passwordHash: string,
): Promise<boolean> {
  return bcrypt.compare(plainPassword, passwordHash);
}

/** Băm refresh token trước khi lưu database. */
export function hashRefreshToken(refreshToken: string): string {
  return createHash("sha256").update(refreshToken, "utf8").digest("hex");
}

/** Tạo JWT: access sống 15 phút, refresh sống 7 ngày. */
export function signAuthToken(
  payload: AuthTokenPayload & { tokenType: "access" | "refresh" },
): string {
  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: payload.tokenType === "access" ? "15m" : "7d",
  });
}

/** Lấy thời điểm hết hạn của token. */
export function getAuthTokenExpiresAt(token: string): string {
  const decoded = jwt.decode(token);
  if (!decoded || typeof decoded !== "object" || typeof decoded.exp !== "number") {
    throw new Error("Invalid auth token expiration");
  }

  return new Date(decoded.exp * 1000).toISOString();
}

/** Kiểm tra chữ ký, hạn và dữ liệu bên trong token. */
export function verifyAuthToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, getJwtSecret()) as unknown;
  if (!decoded || typeof decoded !== "object") {
    throw new Error("Invalid auth token payload");
  }

  const payload = decoded as Record<string, unknown>;
  const roleCode = normalizeRoleCode(payload.roleCode);
  if (
    typeof payload.userId !== "string" ||
    !roleCode ||
    (payload.tokenType !== "access" && payload.tokenType !== "refresh")
  ) {
    throw new Error("Invalid auth token claims");
  }

  return { userId: payload.userId, roleCode, tokenType: payload.tokenType };
}

/** Doc va xac thuc Bearer token tu header Authorization cua request (dung boi web + mobile). */
export function getAuthFromRequest(request: NextRequest): AuthTokenPayload | null {
  const header = request.headers.get("authorization");
  if (!header?.startsWith("Bearer ")) return null;

  try {
    const payload = verifyAuthToken(header.slice("Bearer ".length));
    return payload.tokenType === "access" ? payload : null;
  } catch {
    return null;
  }
}
