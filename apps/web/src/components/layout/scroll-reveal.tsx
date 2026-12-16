// Hiệu ứng hiện dần khi cuộn.

"use client";

import { useEffect, useRef } from "react";

/**
 * Cho khối nội dung hiện dần khi cuộn tới. Nội dung vẫn hiển thị bình thường khi không có JavaScript:
 * lớp ẩn chỉ được gắn sau khi trang đã chạy, và chỉ cho khối đang nằm dưới màn hình.
 */
export function ScrollReveal({ children, delay = 0, className = "" }: { children: React.ReactNode; delay?: number; className?: string }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (element.getBoundingClientRect().top < window.innerHeight) return;
    element.classList.add("dt-reveal");
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        element.classList.add("dt-reveal-in");
        observer.disconnect();
      }
    }, { threshold: 0.12 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return <div ref={ref} className={className} style={{ transitionDelay: `${delay}ms` }}>{children}</div>;
}
