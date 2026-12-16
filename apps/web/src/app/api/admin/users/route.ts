// API /api/admin/users: Danh sách tài khoản.

import type { NextRequest } from "next/server";
import { z } from "zod";
import { RoleCode } from "@delivery/shared";
import { OPERATIONAL_ROLE_CODES, PHONE_IN_USE_MESSAGE, isPhoneInUse, resolveWarehouseAssignment } from "@/lib/admin-user-rules";
import { writeAuditLog } from "@/lib/audit";
import { getAuthFromRequest, hashPassword } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { adminUsersController } from "@/controllers/admin-users.controller";

/** Chỉ ADMIN được quản lý tài khoản. */
function canManageUsers(roleCode: RoleCode): boolean {
  return roleCode === RoleCode.ADMIN;
}

/** Danh sách tài khoản. */
export async function GET(request: NextRequest) {
  return adminUsersController(request);
}

/** Kiểm tra dữ liệu tạo mới. */
const createSchema = z.object({
  full_name: z.string().trim().min(2, "Họ tên phải có ít nhất 2 ký tự").max(120),
  email: z.string().trim().toLowerCase().email("Email không hợp lệ").max(255),
  password: z.string().min(8, "Mật khẩu tối thiểu 8 ký tự").max(100),
  phone: z.string().trim().regex(/^0\d{9}$/, "Số điện thoại phải gồm 10 chữ số và bắt đầu bằng 0").optional(),
  role_code: z.nativeEnum(RoleCode),
  warehouse_id: z.string().uuid().nullable().optional(),
});

/** POST /api/admin/users — Admin tạo tài khoản (nhân viên giao hàng, điều phối viên, nhân viên kho, admin, khách hàng). */
export async function POST(request: NextRequest) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (!canManageUsers(auth.roleCode)) return fail("Forbidden", 403);

  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "Dữ liệu không hợp lệ");
  const input = parsed.data;
  if (!OPERATIONAL_ROLE_CODES.includes(input.role_code) && input.warehouse_id) {
    return fail("Chỉ tài khoản vận hành mới được gán kho", 400);
  }
  // Tài khoản vận hành không có kho thì không làm được việc (báo "chưa được gán kho phụ trách"), nên bắt buộc chọn kho.
  if (OPERATIONAL_ROLE_CODES.includes(input.role_code) && !input.warehouse_id) {
    return fail("Vai trò vận hành phải được gán kho phụ trách khi tạo tài khoản", 400);
  }
  // Khách hàng cần liên hệ được với nhân viên giao hàng nên số điện thoại là bắt buộc.
  if (input.role_code === RoleCode.DELIVERY_STAFF && !input.phone) {
    return fail("Nhân viên giao hàng phải có số điện thoại", 400);
  }
  if (input.phone) {
    const phoneCheck = await isPhoneInUse(input.phone);
    if (phoneCheck.error) return fail(phoneCheck.error, 500);
    if (phoneCheck.inUse) return fail(PHONE_IN_USE_MESSAGE, 409);
  }
  const assignment = await resolveWarehouseAssignment(input.role_code, input.warehouse_id ?? null);
  if (assignment.error) return fail(assignment.error, assignment.status);

  const supabase = getSupabaseServiceClient();
  const { data: role, error: roleError } = await supabase.from("roles").select("id").eq("code", input.role_code).maybeSingle();
  if (roleError) return fail(roleError.message, 500);
  if (!role) return fail("Vai trò không tồn tại", 400);

  const passwordHash = await hashPassword(input.password);
  if (input.role_code === RoleCode.ADMIN) {
    const { data, error } = await supabase.rpc("create_admin_user_atomic", {
      p_full_name: input.full_name,
      p_email: input.email,
      p_password_hash: passwordHash,
      p_phone: input.phone ?? null,
      p_role_id: role.id,
    });
    if (error) {
      if (error.code === "23505") return fail("Email này đã được sử dụng", 409);
      console.error("create_admin_user_atomic failed", error.code);
      return fail("Không thể tạo tài khoản", 500);
    }
    if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.id !== "string") {
      return fail("Không thể tạo tài khoản", 500);
    }
    await writeAuditLog({ userId: auth.userId, action: "USER_CREATED", entityType: "user", entityId: data.id, newData: { email: input.email, role: input.role_code, warehouse_id: null }, request });
    return ok(data, 201);
  }

  const { data, error } = await supabase.from("users").insert({
    full_name: input.full_name,
    email: input.email,
    password_hash: passwordHash,
    phone: input.phone ?? null,
    role_id: role.id,
    status: "active",
    warehouse_id: input.warehouse_id ?? null,
    province: assignment.province,
  }).select("id, full_name, email, phone, province, warehouse_id, status, roles(code, name), warehouses(id, code, name, province, warehouse_level)").single();
  if (error) return fail(error.code === "23505" ? "Email này đã được sử dụng" : error.message, error.code === "23505" ? 409 : 500);

  await writeAuditLog({ userId: auth.userId, action: "USER_CREATED", entityType: "user", entityId: data.id, newData: { email: data.email, role: input.role_code, warehouse_id: input.warehouse_id ?? null }, request });
  return ok(data, 201);
}
