// API /api/locations: Danh sách địa chỉ và kho.

import type { NextRequest } from "next/server";
import { VIETNAM_PROVINCES } from "@delivery/shared";
import { getAuthFromRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { isSuspended, loadAreaCatalog, loadAreaRows } from "@/lib/area-catalog";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

/** Một địa chỉ để lập danh mục. */
interface LocationRow {
  province: string | null;
  district: string | null;
  ward: string | null;
}

/** Danh mục tỉnh, quận, xã. */
interface LocationCatalog {
  provinces: string[];
  districts: Record<string, string[]>;
  wards: Record<string, Record<string, string[]>>;
  wardsByProvince: Record<string, string[]>;
}

/** Cắt khoảng trắng. */
function clean(value: string | null): string {
  return value?.trim() ?? "";
}

/** Sắp xếp theo tiếng Việt, bỏ trùng. */
function sortVietnamese(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right, "vi"));
}

/**
 * GET /api/locations — danh mục tỉnh/quận/xã dùng chung cho các form địa chỉ.
 *
 * Danh mục gồm khu vực do Admin/Điều phối quản lý (bảng administrative_areas) hợp với
 * dữ liệu kho và địa chỉ đã có. Khu vực bị tạm dừng trong mục Khu vực sẽ không còn
 * được đưa ra để chọn, nên không tạo ra tên khu vực tự do làm sai phân kho.
 */
export async function GET(request: NextRequest) {
  const auth = getAuthFromRequest(request);

  const supabase = getSupabaseServiceClient();
  const warehouseRows: LocationRow[] = [];
  const addressRows: LocationRow[] = [];
  const pageSize = 1000;

  // Đọc đủ dữ liệu vì Supabase có thể giới hạn mỗi request ở 1.000 dòng.
  for (let from = 0; ; from += pageSize) {
    const result = await supabase
      .from("warehouses")
      .select("province, district, ward")
      .eq("status", "active")
      .range(from, from + pageSize - 1);
    if (result.error) return fail(result.error.message, 500);
    warehouseRows.push(...((result.data ?? []) as LocationRow[]));
    if (!result.data || result.data.length < pageSize) break;
  }

  // Khách vãng lai chỉ nhận danh mục từ kho, không dùng địa chỉ riêng của khách khác.
  if (auth) {
    for (let from = 0; ; from += pageSize) {
      const result = await supabase
        .from("addresses")
        .select("province, district, ward")
        .range(from, from + pageSize - 1);
      if (result.error) return fail(result.error.message, 500);
      addressRows.push(...((result.data ?? []) as LocationRow[]));
      if (!result.data || result.data.length < pageSize) break;
    }
  }

  const provinces = new Set<string>(VIETNAM_PROVINCES);
  const districts = new Map<string, Set<string>>();
  const wards = new Map<string, Map<string, Set<string>>>();
  const wardsByProvince = new Map<string, Set<string>>();

  /** Thêm một địa chỉ vào danh mục. */
  function addLocation(row: LocationRow): void {
    const province = clean(row.province);
    const district = clean(row.district);
    const ward = clean(row.ward);
    if (!province) return;

    provinces.add(province);

    if (district) {
      const provinceDistricts = districts.get(province) ?? new Set<string>();
      provinceDistricts.add(district);
      districts.set(province, provinceDistricts);
    }

    if (ward) {
      const provinceWards = wardsByProvince.get(province) ?? new Set<string>();
      provinceWards.add(ward);
      wardsByProvince.set(province, provinceWards);

      if (district) {
        const provinceWardMap = wards.get(province) ?? new Map<string, Set<string>>();
        const districtWards = provinceWardMap.get(district) ?? new Set<string>();
        districtWards.add(ward);
        provinceWardMap.set(district, districtWards);
        wards.set(province, provinceWardMap);
      }
    }
  }

  for (const row of warehouseRows) addLocation(row);
  for (const row of addressRows) addLocation(row);

  // Khu vực do Admin/Điều phối quản lý: thêm các khu vực đang hoạt động và loại các khu vực tạm dừng.
  const areaRows = await loadAreaRows();
  const areaCatalog = areaRows.length > 0 ? await loadAreaCatalog() : null;
  if (areaCatalog) {
    const byId = new Map(areaRows.map((area) => [area.id, area]));
    for (const area of areaRows) {
      if (area.status !== "active") continue;
      if (area.level === "PROVINCE") {
        addLocation({ province: area.name, district: null, ward: null });
        continue;
      }
      const parent = area.parent_id ? byId.get(area.parent_id) : undefined;
      if (!parent) continue;
      if (area.level === "DISTRICT") {
        addLocation({ province: parent.name, district: area.name, ward: null });
        continue;
      }
      const district = parent.level === "DISTRICT" ? parent : null;
      const province = district ? (district.parent_id ? byId.get(district.parent_id) : undefined) : parent;
      if (province) addLocation({ province: province.name, district: district?.name ?? null, ward: area.name });
    }
  }
  /** Kiểm tra địa bàn đang ngừng phục vụ. */
  const suspended = (province: string, district?: string, ward?: string): boolean =>
    areaCatalog ? isSuspended(areaCatalog, { province, district, ward }) : false;

  const districtRecord: Record<string, string[]> = {};
  for (const [province, values] of districts) {
    if (suspended(province)) continue;
    districtRecord[province] = sortVietnamese([...values].filter((district) => !suspended(province, district)));
  }

  const wardRecord: Record<string, Record<string, string[]>> = {};
  for (const [province, districtMap] of wards) {
    if (suspended(province)) continue;
    wardRecord[province] = {};
    for (const [district, values] of districtMap) {
      if (suspended(province, district)) continue;
      wardRecord[province][district] = sortVietnamese([...values].filter((ward) => !suspended(province, district, ward)));
    }
  }

  const wardsByProvinceRecord: Record<string, string[]> = {};
  for (const [province, values] of wardsByProvince) {
    if (suspended(province)) continue;
    wardsByProvinceRecord[province] = sortVietnamese([...values].filter((ward) => !suspended(province, undefined, ward)));
  }

  const catalog: LocationCatalog = {
    provinces: sortVietnamese([...provinces].filter((province) => !suspended(province))),
    districts: districtRecord,
    wards: wardRecord,
    wardsByProvince: wardsByProvinceRecord,
  };

  return ok(catalog);
}
