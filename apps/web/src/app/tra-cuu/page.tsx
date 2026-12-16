// Trang tra cứu đơn công khai.

import { TrackingSearchPage } from "@/components/orders/tracking";

/** Trang tra cứu đơn công khai. */
export default function PublicTrackingPage(): React.JSX.Element {
  return (
    <main className="mx-auto min-h-screen max-w-[900px] space-y-6 px-5 py-10 text-dt-text">
      <TrackingSearchPage publicMode />
      <section className="rounded-dt border border-dt-border bg-dt-panel p-5" aria-labelledby="public-blockchain-info">
        <h2 id="public-blockchain-info" className="text-sm font-semibold">Xác minh các mốc giao nhận</h2>
        <p className="mt-2 text-[12px] leading-5 text-dt-muted">
          Một số sự kiện có thể được đối chiếu với bản ghi Blockchain để phát hiện dữ liệu không khớp.
          Kết quả này bổ sung cho hành trình đơn hàng, không thay thế xác nhận giao nhận thực tế.
        </p>
        <p className="mt-2 text-[11px] leading-5 text-dt-muted">
          Bạn cũng có thể quét mã QR trên phiếu hoặc nhãn vận đơn bằng camera điện thoại để mở trực tiếp trang tra cứu.
          Không cần đăng nhập.
        </p>
      </section>
    </main>
  );
}
