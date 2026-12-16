// API /api/contacts/[id]/addresses/[addressId]: Sửa một địa chỉ của liên hệ.

import type { NextRequest } from "next/server";
import type { Database } from "@delivery/database";
import { RoleCode, updateAddressSchema } from "@delivery/shared";
import { getSupabaseServiceClient } from "@/lib/supabase/server";
import { getAuthFromRequest } from "@/lib/auth";
import { ok, fail } from "@/lib/api-response";
import { addressGeoChanges } from "@/lib/geo";
import { suspendedAreaError } from "@/lib/area-catalog";

/** Kiểu dữ liệu thêm địa chỉ. */
type AddressInsert = Database["public"]["Tables"]["addresses"]["Insert"];

/** Tham số trên đường dẫn API. */
interface RouteParams {
  params: Promise<{ id: string; addressId: string }>;
}

/** Vai trò được xem mọi liên hệ. */
function seesAllContacts(roleCode: RoleCode): boolean {
  return roleCode === RoleCode.ADMIN;
}

/** Kiểm tra vai trò được quản lý liên hệ. */
function canManageContacts(roleCode: RoleCode): boolean {
  return roleCode === RoleCode.ADMIN || roleCode === RoleCode.CUSTOMER || roleCode === RoleCode.DISPATCHER;
}

/** Đọc địa chỉ nếu người dùng có quyền. */
async function getAccessibleAddress(contactId: string, addressId: string, userId: string, roleCode: RoleCode) {
  const supabase = getSupabaseServiceClient();
  const { data: address, error } = await supabase
    .from("addresses")
    .select("*")
    .eq("id", addressId)
    .eq("contact_id", contactId)
    .maybeSingle();
  if (error) return { supabase, address: null, response: fail(error.message, 500) };
  if (!address) return { supabase, address: null, response: fail("Không tìm thấy địa chỉ", 404) };

  const { data: contact, error: contactError } = await supabase
    .from("contacts")
    .select("id, user_id, default_address_id")
    .eq("id", contactId)
    .maybeSingle();
  if (contactError) return { supabase, address: null, response: fail(contactError.message, 500) };
  if (!contact) return { supabase, address: null, response: fail("Không tìm thấy liên hệ", 404) };
  if (!seesAllContacts(roleCode) && contact.user_id !== userId) {
    return { supabase, address: null, response: fail("Forbidden", 403) };
  }

  return { supabase, address, contact, response: null };
}

/** PATCH /api/contacts/:id/addresses/:addressId — sửa địa chỉ. */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (!canManageContacts(auth.roleCode)) return fail("Forbidden", 403);

  const { id, addressId } = await params;
  const access = await getAccessibleAddress(id, addressId, auth.userId, auth.roleCode);
  if (access.response) return access.response;

  const parsed = updateAddressSchema.safeParse(await request.json());
  if (!parsed.success) return fail(parsed.error.message);
  if (Object.keys(parsed.data).length === 0) return fail("Không có dữ liệu cần cập nhật");
  if (parsed.data.province !== undefined || parsed.data.district !== undefined || parsed.data.ward !== undefined) {
    const suspendedError = await suspendedAreaError([{
      title: "Khu vực",
      province: parsed.data.province ?? access.address?.province,
      district: parsed.data.district ?? access.address?.district,
      ward: parsed.data.ward ?? access.address?.ward,
    }]);
    if (suspendedError) return fail(suspendedError, 400);
  }

  const changes: {
    recipient_name?: string;
    phone?: string;
    address_line?: string;
    ward?: string | null;
    district?: string | null;
    province?: string | null;
    is_default?: boolean;
  } = {};
  if (parsed.data.recipient_name !== undefined) changes.recipient_name = parsed.data.recipient_name;
  if (parsed.data.phone !== undefined) changes.phone = parsed.data.phone;
  if (parsed.data.address_line !== undefined) changes.address_line = parsed.data.address_line;
  if (parsed.data.ward !== undefined) changes.ward = parsed.data.ward || null;
  if (parsed.data.district !== undefined) changes.district = parsed.data.district || null;
  if (parsed.data.province !== undefined) changes.province = parsed.data.province || null;

  const makeDefault = parsed.data.is_default === true;
  changes.is_default = makeDefault || access.address?.is_default === true;

  // Địa chỉ đã được dùng trong đơn thì không sửa tại chỗ: đơn tham chiếu địa chỉ theo id nên mọi thay đổi
  // sẽ làm đổi cả lịch sử giao nhận. Thay vào đó tạo bản ghi địa chỉ mới mang nội dung đã sửa và để bản cũ
  // giữ nguyên cho các đơn đã tạo.
  const { count: usedInOrders, error: usageError } = await access.supabase
    .from("orders")
    .select("id", { count: "exact", head: true })
    .or(`pickup_address_id.eq.${addressId},delivery_address_id.eq.${addressId}`);
  if (usageError) return fail(usageError.message, 500);
  /** Cho biết nội dung địa chỉ có thay đổi. */
  const contentChanged = Object.keys(parsed.data).some((key) => key !== "is_default");
  const copyOnWrite = (usedInOrders ?? 0) > 0 && contentChanged && access.address;

  let updated;
  let currentAddressId = addressId;
  if (copyOnWrite && access.address) {
    const insertRow: AddressInsert = { ...access.address, ...changes, ...addressGeoChanges(parsed.data) };
    delete insertRow.id;
    delete insertRow.created_at;
    delete insertRow.updated_at;
    const { data: created, error: createError } = await access.supabase
      .from("addresses")
      .insert(insertRow)
      .select("*")
      .single();
    if (createError || !created) return fail(createError?.message ?? "Không tạo được địa chỉ mới", 500);
    updated = created;
    currentAddressId = created.id;
    if (access.address.is_default) {
      const { error: demoteError } = await access.supabase.from("addresses").update({ is_default: false }).eq("id", addressId);
      if (demoteError) return fail(demoteError.message, 500);
      const { error: defaultError } = await access.supabase.from("contacts").update({ default_address_id: created.id }).eq("id", id);
      if (defaultError) return fail(defaultError.message, 500);
    }
  } else {
    const { data, error } = await access.supabase
      .from("addresses")
      .update({ ...changes, ...addressGeoChanges(parsed.data) })
      .eq("id", addressId)
      .select("*")
      .single();
    if (error) return fail(error.message, 500);
    updated = data;
  }

  if (makeDefault) {
    const { error: clearError } = await access.supabase
      .from("addresses")
      .update({ is_default: false })
      .eq("contact_id", id)
      .neq("id", currentAddressId);
    if (clearError) return fail(clearError.message, 500);
    const { error: contactError } = await access.supabase
      .from("contacts")
      .update({ default_address_id: currentAddressId })
      .eq("id", id);
    if (contactError) return fail(contactError.message, 500);
  }

  return ok(updated);
}

/** DELETE /api/contacts/:id/addresses/:addressId — xóa địa chỉ chưa tham gia đơn. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const auth = getAuthFromRequest(request);
  if (!auth) return fail("Unauthorized", 401);
  if (!canManageContacts(auth.roleCode)) return fail("Forbidden", 403);

  const { id, addressId } = await params;
  const access = await getAccessibleAddress(id, addressId, auth.userId, auth.roleCode);
  if (access.response) return access.response;

  const { count, error: orderError } = await access.supabase
    .from("orders")
    .select("id", { count: "exact", head: true })
    .or(`pickup_address_id.eq.${addressId},delivery_address_id.eq.${addressId}`);
  if (orderError) return fail(orderError.message, 500);
  if ((count ?? 0) > 0) {
    return fail("Không thể xóa địa chỉ đã được dùng trong đơn hàng để bảo toàn lịch sử giao nhận", 409);
  }

  const { error } = await access.supabase.from("addresses").delete().eq("id", addressId);
  if (error) return fail(error.message, 500);

  if (access.address?.is_default) {
    const { data: nextAddress, error: nextError } = await access.supabase
      .from("addresses")
      .select("id")
      .eq("contact_id", id)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (nextError) return fail(nextError.message, 500);

    if (nextAddress) {
      const { error: updateAddressError } = await access.supabase
        .from("addresses")
        .update({ is_default: true })
        .eq("id", nextAddress.id);
      if (updateAddressError) return fail(updateAddressError.message, 500);
    }
    const { error: contactError } = await access.supabase
      .from("contacts")
      .update({ default_address_id: nextAddress?.id ?? null })
      .eq("id", id);
    if (contactError) return fail(contactError.message, 500);
  }

  return ok({ id: addressId });
}
