// Truy vấn vai trò.

import type { DatabaseService } from "@/database/database.service";

/** Một vai trò. */
export interface RoleRecord {
  id: string;
  code: string;
}

/** Repository vai trò. */
export class RoleRepository {
  constructor(private readonly database: DatabaseService) {}

  /** Tìm vai trò theo mã. */
  async findByCode(code: string): Promise<RoleRecord | null> {
    const { data, error } = await this.database
      .getClient()
      .from("roles")
      .select("id, code")
      .eq("code", code)
      .maybeSingle();

    if (error) throw new Error("Failed to load role configuration");
    return data;
  }

  /** Tìm vai trò theo id. */
  async findById(id: string): Promise<RoleRecord | null> {
    const { data, error } = await this.database
      .getClient()
      .from("roles")
      .select("id, code")
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error("Failed to load role configuration");
    return data;
  }
}
