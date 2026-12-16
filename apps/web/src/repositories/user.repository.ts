// Truy vấn người dùng.

import type { DatabaseService } from "@/database/database.service";
import type { PublicUser, User } from "@/models/schemas/User.schema";

/** Điều kiện lọc và phân trang. */
export interface ListUsersParams {
  page: number;
  limit: number;
  search?: string;
  role?: string;
  status?: User["status"];
}

/** Kết quả danh sách người dùng. */
export interface ListUsersResult {
  users: Array<PublicUser & {
    province: string | null;
    warehouse_id: string | null;
    roles: { code: string; name: string } | null;
    warehouses: {
      id: string;
      code: string;
      name: string;
      province: string;
      warehouse_level: string;
    } | null;
  }>;
  total: number;
}

/** Người dùng kèm mật khẩu băm. */
export interface PasswordUserRecord {
  id: string;
  password_hash: string;
  status: User["status"];
}

/** Thoát ký tự đặc biệt khi tìm kiếm. */
export function escapePostgrestIlikeValue(value: string): string {
  const sqlPattern = value.replace(/[\\%_]/g, "\\$&");
  const postgrestValue = sqlPattern.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

  return postgrestValue;
}

/** Repository người dùng. */
export class UserRepository {
  constructor(private readonly database: DatabaseService) {}

  /** Tìm id người dùng theo email. */
  async findByEmail(email: string): Promise<Pick<User, "id"> | null> {
    const { data, error } = await this.database
      .getClient()
      .from("users")
      .select("id")
      .eq("email", email)
      .maybeSingle();

    if (error) throw new Error("Failed to check account email");
    return data;
  }

  /** Tìm thông tin công khai theo email. */
  async findPublicByEmail(email: string): Promise<PublicUser | null> {
    const { data, error } = await this.database
      .getClient()
      .from("users")
      .select(
        "id, role_id, full_name, email, phone, avatar, province, warehouse_id, status, created_at, updated_at, last_login_at",
      )
      .eq("email", email)
      .maybeSingle();

    if (error) throw new Error("Failed to load account");
    return data;
  }

  /** Tìm người dùng theo id. */
  async findById(id: string): Promise<PublicUser | null> {
    const { data, error } = await this.database
      .getClient()
      .from("users")
      .select(
        "id, role_id, full_name, email, phone, avatar, province, warehouse_id, status, created_at, updated_at, last_login_at, warehouses(id, code, name, province, warehouse_level)",
      )
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error("Failed to load account");
    return data;
  }

  /** Danh sách người dùng có lọc và phân trang. */
  async listUsers(params: ListUsersParams): Promise<ListUsersResult> {
    const from = (params.page - 1) * params.limit;
    const to = from + params.limit - 1;
    let query = this.database
      .getClient()
      .from("users")
      .select(
        "id, role_id, full_name, email, phone, avatar, province, warehouse_id, status, created_at, updated_at, last_login_at, roles!inner(code, name), warehouses(id, code, name, province, warehouse_level)",
        { count: "exact" },
      )
      .range(from, to)
      .order("created_at", { ascending: false });

    if (params.search) {
      const search = escapePostgrestIlikeValue(params.search);
      query = query.or(`full_name.ilike."%${search}%",email.ilike."%${search}%"`);
    }
    if (params.role) {
      query = query.eq("roles.code", params.role);
    }
    if (params.status) {
      query = query.eq("status", params.status);
    }

    const { data, error, count } = await query;
    if (error) throw new Error("Failed to load users");

    return {
      users: (data ?? []) as unknown as ListUsersResult["users"],
      total: count ?? 0,
    };
  }

  /** Lấy mật khẩu băm để kiểm tra. */
  async findPasswordUserById(id: string): Promise<PasswordUserRecord | null> {
    const { data, error } = await this.database
      .getClient()
      .from("users")
      .select("id, password_hash, status")
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error("Failed to load account");
    return data;
  }

  /** Cập nhật mật khẩu băm. */
  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    const { error } = await this.database
      .getClient()
      .from("users")
      .update({ password_hash: passwordHash })
      .eq("id", id);

    if (error) throw new Error("Failed to update password");
  }

  /** Cập nhật hồ sơ. */
  async updateProfile(
    id: string,
    input: {
      full_name?: string;
      phone?: string | null;
      avatar?: string | null;
    },
  ): Promise<void> {
    const { error } = await this.database
      .getClient()
      .from("users")
      .update({
        ...input,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    if (error) throw new Error("Failed to update profile");
  }

  /** Tạo người dùng. */
  async createUser(input: {
    role_id: string;
    full_name: string;
    email: string;
    password_hash: string;
    phone: string | null;
    status: User["status"];
  }): Promise<PublicUser> {
    const { data, error } = await this.database
      .getClient()
      .from("users")
      .insert(input)
      .select("id, role_id, full_name, email, phone, avatar, province, warehouse_id, status, created_at, updated_at, last_login_at")
      .single();

    if (error) {
      if (error.code === "23505") {
        throw new Error("An account with this email already exists");
      }
      throw new Error("Failed to create account");
    }

    return data;
  }
}
