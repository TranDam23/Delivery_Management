// Kiểu dữ liệu bảng users.

import type { Database } from "@delivery/database";

/** Một dòng người dùng. */
export type User = Database["public"]["Tables"]["users"]["Row"];
/** Dữ liệu thêm người dùng. */
export type UserInsert = Database["public"]["Tables"]["users"]["Insert"];
/** Dữ liệu cập nhật người dùng. */
export type UserUpdate = Database["public"]["Tables"]["users"]["Update"];
/** Hồ sơ công khai của tài khoản: bỏ mật khẩu và các cấu hình riêng của shipper (đọc qua thư viện shipper-capacity). */
export type PublicUser = Omit<User, "password_hash" | "shipper_type" | "daily_assignment_limit">;
