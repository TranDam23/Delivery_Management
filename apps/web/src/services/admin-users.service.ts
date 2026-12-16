// Nghiệp vụ danh sách tài khoản.

import { normalizeRoleCode, type RoleCode } from "@delivery/shared";
import type { PublicUser } from "@/models/schemas/User.schema";
import {
  UserRepository,
  type ListUsersParams,
  type ListUsersResult,
} from "@/repositories/user.repository";
import { WarehouseRepository } from "@/repositories/warehouse.repository";

/** Một tài khoản trong danh sách. */
export interface AdminUser {
  id: string;
  role: RoleCode;
  fullName: string;
  email: string;
  phone: string | null;
  avatar: string | null;
  status: PublicUser["status"];
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  full_name: string;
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
}

/** Service danh sách tài khoản. */
export class AdminUsersService {
  constructor(
    private readonly users: UserRepository,
    private readonly warehouses: WarehouseRepository,
  ) {}

  /** Danh sách tài khoản có phân trang. */
  async listUsers(params: ListUsersParams): Promise<{
    users: AdminUser[];
    warehouses: Awaited<ReturnType<WarehouseRepository["listActive"]>>;
    pagination: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
    };
  }> {
    const [result, warehouses]: [ListUsersResult, Awaited<ReturnType<WarehouseRepository["listActive"]>>] = await Promise.all([
      this.users.listUsers(params),
      this.warehouses.listActive(),
    ]);

    /** Đổi dữ liệu sang dạng trả về. */
    const users = result.users.map((user) => {
      const roleCode: RoleCode | null = normalizeRoleCode(user.roles?.code ?? "");
      if (!roleCode) throw new Error("Account role is invalid");

      return {
        id: user.id,
        role: roleCode,
        fullName: user.full_name,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        avatar: user.avatar,
        province: user.province,
        warehouse_id: user.warehouse_id,
        roles: user.roles,
        warehouses: user.warehouses,
        status: user.status,
        createdAt: user.created_at,
        updatedAt: user.updated_at,
        lastLoginAt: user.last_login_at,
      };
    });

    return {
      users,
      warehouses,
      pagination: {
        page: params.page,
        limit: params.limit,
        total: result.total,
        totalPages: Math.ceil(result.total / params.limit),
      },
    };
  }
}
