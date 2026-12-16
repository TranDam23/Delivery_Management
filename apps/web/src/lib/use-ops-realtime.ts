// Hook tự tải lại dữ liệu khi có thay đổi vận hành.

"use client";

import { RoleCode } from "@delivery/shared";
import { useEffect, useRef } from "react";
import { useAuthSession } from "@/components/auth/auth-session-provider";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

/** Gộp nhiều tín hiệu liên tiếp (một thao tác có thể đổi nhiều chặng) thành một lần tải lại. */
const DEBOUNCE_MS = 400;
/** Khi kênh realtime chưa kết nối được, quay lại hỏi định kỳ để màn hình vẫn cập nhật. */
const FALLBACK_POLL_MS = 30_000;

/** Kênh tín hiệu theo vai trò: shipper chỉ nghe kênh của mình, các vai trò khác nghe kênh chung. */
export function opsChannelTopic(roleCode: RoleCode, userId: string): string {
  return roleCode === RoleCode.DELIVERY_STAFF ? `ops:user:${userId}` : "ops:all";
}

/**
 * Tự gọi `onChange` khi chặng vận chuyển hoặc sự kiện kho thay đổi (phân công, nhập kho, xuất kho...).
 * Tín hiệu đến từ database qua Supabase Realtime Broadcast và không chứa dữ liệu đơn, nên `onChange`
 * phải tải lại dữ liệu qua API có xác thực. Nếu kênh không kết nối được thì hỏi lại mỗi 30 giây.
 */
export function useOpsRealtime(onChange: () => void): void {
  const { session } = useAuthSession();
  const callbackRef = useRef(onChange);
  callbackRef.current = onChange;

  const roleCode = session.user?.roleCode ?? null;
  const userId = session.user?.id ?? null;

  useEffect(() => {
    if (!roleCode || !userId) return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let connected = false;
    let everConnected = false;
    /** Gọi tải lại, gộp các thay đổi liên tiếp. */
    const refresh = (): void => {
      if (document.hidden) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => callbackRef.current(), DEBOUNCE_MS);
    };

    /** Hàm hủy đăng ký kênh. */
    let cleanup = (): void => {};
    try {
      const client = getSupabaseBrowserClient();
      /** Kênh realtime đang nghe. */
      const channel = client
        .channel(opsChannelTopic(roleCode, userId), { config: { broadcast: { self: false } } })
        .on("broadcast", { event: "changed" }, refresh)
        .subscribe((status) => {
          connected = status === "SUBSCRIBED";
          // Kết nối lại sau khi mất mạng: dữ liệu có thể đã đổi trong lúc mất tín hiệu.
          if (connected && everConnected) refresh();
          if (connected) everConnected = true;
        });
      cleanup = () => { void client.removeChannel(channel); };
    } catch {
      // Không khởi tạo được kênh (thiếu cấu hình Supabase): dùng hỏi định kỳ bên dưới.
    }

    /** Tải lại định kỳ khi mất kết nối realtime. */
    const poll = window.setInterval(() => { if (!connected) refresh(); }, FALLBACK_POLL_MS);
    // Quay lại tab sau một lúc: tải ngay vì có thể đã bỏ lỡ tín hiệu khi tab bị tạm ngưng.
    const onVisible = (): void => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      cleanup();
    };
  }, [roleCode, userId]);
}
