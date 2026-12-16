// Hook nhớ vị trí cuộn.

"use client";

import { useCallback } from "react";

/**
 * Nhớ vị trí cuộn của một khung (ví dụ menu bên trái) giữa các lần chuyển trang.
 * Mỗi trang dựng lại thanh menu từ đầu nên nếu không nhớ thì menu luôn trượt về đầu sau khi chọn mục.
 * Vị trí lưu trong sessionStorage; trình duyệt chặn lưu trữ thì bỏ qua, menu vẫn dùng bình thường.
 */
export function useScrollMemory(key: string): {
  ref: (element: HTMLElement | null) => void;
  onScroll: (event: React.UIEvent<HTMLElement>) => void;
} {
  /** Khôi phục vị trí cuộn khi phần tử xuất hiện. */
  const ref = useCallback((element: HTMLElement | null): void => {
    if (!element) return;
    try {
      const saved = Number(window.sessionStorage.getItem(key));
      if (Number.isFinite(saved) && saved > 0) element.scrollTop = saved;
    } catch {
      // Không đọc được vị trí đã lưu: giữ nguyên ở đầu.
    }
  }, [key]);

  /** Lưu vị trí cuộn. */
  const onScroll = useCallback((event: React.UIEvent<HTMLElement>): void => {
    try {
      window.sessionStorage.setItem(key, String(event.currentTarget.scrollTop));
    } catch {
      // Không lưu được thì thôi.
    }
  }, [key]);

  return { ref, onScroll };
}
