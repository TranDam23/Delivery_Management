/** Hàm tìm đơn trong CSDL (search_orders_page_filtered) từ chối trang lớn hơn 100 dòng. */
export const SEARCH_PAGE_SIZE = 100;

/** Một trang kết quả truy vấn. */
type PageResult<E> = { data: Array<{ order_id: string | null }> | null; error: E | null };

/** Gom mã đơn qua nhiều trang cho đến khi hết dữ liệu hoặc đủ maxRows. */
export async function collectOrderIds<E>(
  fetchPage: (page: number, pageSize: number) => PromiseLike<PageResult<E>>,
  maxRows: number,
): Promise<{ ids: string[]; error: E | null }> {
  // Set: đơn mới tạo trong lúc đang xuất làm lệch trang, không được ghi trùng dòng.
  const ids = new Set<string>();
  const lastPage = Math.ceil(maxRows / SEARCH_PAGE_SIZE);
  for (let page = 1; page <= lastPage; page += 1) {
    const { data, error } = await fetchPage(page, SEARCH_PAGE_SIZE);
    if (error) return { ids: [], error };
    const rows = data ?? [];
    for (const row of rows) if (row.order_id !== null) ids.add(row.order_id);
    if (rows.length < SEARCH_PAGE_SIZE) break;
  }
  return { ids: [...ids].slice(0, maxRows), error: null };
}
