// Tải file từ API có xác thực về máy.

"use client";

import { getToken } from "@/lib/api-client";

/**
 * Tải một tệp từ API cần đăng nhập (ví dụ CSV): trình duyệt không gửi được header Authorization khi chỉ mở liên kết,
 * nên gọi fetch kèm token rồi kích hoạt tải xuống từ dữ liệu nhận về.
 */
export async function downloadAuthenticatedFile(path: string, fallbackName: string): Promise<void> {
  const token = getToken();
  const response = await fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) {
    let message = "Không tải được tệp.";
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Phản hồi không phải JSON: dùng thông báo mặc định.
    }
    throw new Error(message);
  }
  const disposition = response.headers.get("Content-Disposition") ?? "";
  const name = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
