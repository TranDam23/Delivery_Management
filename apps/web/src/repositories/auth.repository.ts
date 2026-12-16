// Truy vấn database cho đăng nhập.

import type { DatabaseService } from "@/database/database.service";
import type { User } from "@/models/schemas/User.schema";

/** Người dùng kèm mật khẩu băm. */
export interface AuthUserRecord {
  id: string;
  full_name: string;
  email: string;
  password_hash: string;
  phone: string | null;
  province: string | null;
  warehouse_id: string | null;
  avatar: string | null;
  status: User["status"];
  roleCode: string | null;
}

/** Repository đăng nhập. */
export class AuthRepository {
  constructor(private readonly database: DatabaseService) {}

  /** Tìm người dùng theo email. */
  async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    const { data, error } = await this.database
      .getClient()
      .from("users")
      .select(
        "id, full_name, email, password_hash, phone, province, warehouse_id, avatar, status, roles(code)",
      )
      .eq("email", email)
      .maybeSingle();

    if (error) throw new Error("Failed to load account");

    const record = data as unknown as {
      id: string;
      full_name: string;
      email: string;
      password_hash: string;
      phone: string | null;
      province: string | null;
      warehouse_id: string | null;
      avatar: string | null;
      status: User["status"];
      roles: { code: string } | null;
    } | null;

    return record
      ? {
          id: record.id,
          full_name: record.full_name,
          email: record.email,
          password_hash: record.password_hash,
          phone: record.phone,
          province: record.province,
          warehouse_id: record.warehouse_id,
          avatar: record.avatar,
          status: record.status,
          roleCode: record.roles?.code ?? null,
        }
      : null;
  }

  /** Ghi thời điểm đăng nhập gần nhất. */
  async updateLastLoginAt(userId: string): Promise<void> {
    const { error } = await this.database
      .getClient()
      .from("users")
      .update({ last_login_at: new Date().toISOString() })
      .eq("id", userId);

    if (error) throw new Error("Failed to update login timestamp");
  }
}
