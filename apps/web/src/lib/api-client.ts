// Gọi API từ trình duyệt và quản lý token, thông tin người dùng đã đăng nhập.

"use client";

import type { ApiResponse } from "@delivery/shared";

/** Khóa lưu token trong trình duyệt. */
const TOKEN_KEY = "delivertrust_token";
/** Khóa lưu thông tin người dùng. */
const USER_KEY = "delivertrust_user";
/** Tên sự kiện báo token thay đổi. */
const AUTH_TOKEN_CHANGED_EVENT = "delivertrust:auth-token-changed";

/**
 * Token JWT do POST /api/auth/login tra ve trong body (khong phai cookie), nen
 * phia trinh duyet tu luu. Man dang nhap thuoc nhom "Tai khoan" cua thanh vien
 * con lai; o day chi doc/ghi token de cac man cua nhom Nguoi gui/nhan goi API.
 */
function getStoredValue(key: string): string | null {
  if (typeof window === "undefined") return null;

  return window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key);
}

/** Lấy token đăng nhập hiện tại. */
export function getToken(): string | null {
  return getStoredValue(TOKEN_KEY);
}

/** Subscribe to both local auth changes and sign-in/out in another browser tab. */
export function subscribeAuthToken(listener: () => void): () => void {
  window.addEventListener(AUTH_TOKEN_CHANGED_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(AUTH_TOKEN_CHANGED_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

/** Lưu token; "ghi nhớ" thì lưu lâu dài, không thì chỉ trong phiên. */
export function setToken(token: string, remember = true): void {
  const target = remember ? window.localStorage : window.sessionStorage;
  const other = remember ? window.sessionStorage : window.localStorage;

  other.removeItem(TOKEN_KEY);
  target.setItem(TOKEN_KEY, token);
  window.dispatchEvent(new Event(AUTH_TOKEN_CHANGED_EVENT));
}

/** Đọc thông tin người dùng đã lưu; dữ liệu hỏng thì xóa. */
export function getStoredUser<T>(): T | null {
  const raw = getStoredValue(USER_KEY);
  if (!raw) return null;

  try {
    return JSON.parse(raw) as T;
  } catch {
    clearStoredUser();
    return null;
  }
}

/** Lưu thông tin người dùng. */
export function setStoredUser<T>(user: T, remember = true): void {
  const target = remember ? window.localStorage : window.sessionStorage;
  const other = remember ? window.sessionStorage : window.localStorage;

  other.removeItem(USER_KEY);
  target.setItem(USER_KEY, JSON.stringify(user));
}

/** Cập nhật user cache mà vẫn giữ cách lưu của phiên đăng nhập hiện tại. */
export function updateStoredUser<T>(user: T): void {
  const remember = typeof window !== "undefined" && window.localStorage.getItem(TOKEN_KEY) !== null;
  setStoredUser(user, remember);
}

/** Xóa thông tin người dùng. */
export function clearStoredUser(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(USER_KEY);
  window.sessionStorage.removeItem(USER_KEY);
}

/** Đăng xuất: xóa token và thông tin người dùng. */
export function clearAuth(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
  window.sessionStorage.removeItem(TOKEN_KEY);
  clearStoredUser();
  window.dispatchEvent(new Event(AUTH_TOKEN_CHANGED_EVENT));
}

/** Lỗi trả về từ API kèm mã HTTP. */
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Goi API noi bo kem Bearer token, tra thang phan `data` cua ApiResponse. */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getToken();
  const response = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload?.success) {
    throw new ApiError(payload?.error ?? `Lỗi ${response.status}`, response.status);
  }

  return payload.data as T;
}

/**
 * Gửi multipart/form-data (tải ảnh). Không đặt Content-Type để trình duyệt
 * tự thêm boundary cho FormData.
 */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const token = getToken();
  const response = await fetch(path, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: form,
  });

  let payload: ApiResponse<T> | null = null;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload?.success) {
    throw new ApiError(payload?.error ?? `Lỗi ${response.status}`, response.status);
  }

  return payload.data as T;
}
