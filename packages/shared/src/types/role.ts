// Kiểu dữ liệu vai trò và quyền.

/** Vai trò. */
export interface Role {
  id: string;
  name: string;
  code: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

/** Quyền. */
export interface Permission {
  id: string;
  name: string;
  code: string;
  module: string;
  description: string | null;
  created_at: string;
  updated_at: string;
}

/** Liên kết vai trò và quyền. */
export interface RolePermission {
  role_id: string;
  permission_id: string;
}
