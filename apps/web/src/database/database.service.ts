// Lớp bọc kết nối database.

import { getSupabaseServiceClient } from "@/lib/supabase/server";
import type { Database } from "@delivery/database";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Cung cấp client Supabase cho các repository. */
export class DatabaseService {
  private readonly client: SupabaseClient<Database>;

  constructor(client?: SupabaseClient<Database>) {
    this.client = client ?? getSupabaseServiceClient();
  }

  /** Trả client Supabase. */
  getClient(): SupabaseClient<Database> {
    return this.client;
  }
}
