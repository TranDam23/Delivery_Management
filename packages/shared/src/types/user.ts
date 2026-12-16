// Kiểu dữ liệu người dùng.

import type { UserStatus } from "../enums";

/** Người dùng. */
export interface User {
  id: string;
  role_id: string;
  full_name: string;
  email: string;
  password_hash: string;
  phone: string | null;
  province: string | null;
  warehouse_id: string | null;
  avatar: string | null;
  status: UserStatus;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

/** Người dùng không kèm mật khẩu băm. */
export type PublicUser = Omit<User, "password_hash">;
