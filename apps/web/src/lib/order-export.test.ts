import { describe, expect, it } from "vitest";
import { collectOrderIds, SEARCH_PAGE_SIZE } from "./order-export";

/** Giả lập hàm tìm đơn: từ chối trang quá 100 dòng, không có kết quả thì trả một dòng order_id null. */
function fakeSearch(total: number) {
  const calls: number[] = [];
  const fetchPage = async (page: number, pageSize: number) => {
    calls.push(page);
    if (pageSize > 100) return { data: null, error: "Invalid order page" };
    const start = (page - 1) * pageSize;
    const rows: Array<{ order_id: string | null }> = Array.from(
      { length: Math.max(0, Math.min(pageSize, total - start)) },
      (_, i) => ({ order_id: `o${start + i}` }),
    );
    return { data: rows.length ? rows : [{ order_id: null }], error: null };
  };
  return { fetchPage, calls };
}

describe("collectOrderIds", () => {
  it("không yêu cầu trang lớn hơn giới hạn của CSDL và gom đủ nhiều trang", async () => {
    const { fetchPage, calls } = fakeSearch(250);
    const result = await collectOrderIds(fetchPage, 5000);
    expect(SEARCH_PAGE_SIZE).toBeLessThanOrEqual(100);
    expect(result.error).toBeNull();
    expect(result.ids).toHaveLength(250);
    expect(calls).toEqual([1, 2, 3]);
  });

  it("trả danh sách rỗng khi không có đơn khớp", async () => {
    const { fetchPage } = fakeSearch(0);
    expect(await collectOrderIds(fetchPage, 5000)).toEqual({ ids: [], error: null });
  });

  it("dừng ở số dòng tối đa", async () => {
    const { fetchPage, calls } = fakeSearch(1000);
    const result = await collectOrderIds(fetchPage, 300);
    expect(result.ids).toHaveLength(300);
    expect(calls).toEqual([1, 2, 3]);
  });

  it("trả lỗi khi một trang đọc thất bại", async () => {
    const result = await collectOrderIds(async () => ({ data: null, error: "boom" }), 5000);
    expect(result).toEqual({ ids: [], error: "boom" });
  });
});
