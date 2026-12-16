// Trang giới thiệu cách hoạt động.

import type { Metadata } from "next";
import { PublicInfoPage, SectionTitle } from "@/components/layout/public-info-page";

/** Tiêu đề và mô tả trang. */
export const metadata: Metadata = {
  title: "Cách hoạt động | DeliverTrust",
  description: "Quy trình một đơn hàng đi qua DeliverTrust: tạo đơn, lấy hàng, nhập kho, trung chuyển, giao hàng và đối soát.",
};

const STEPS = [
  {
    title: "Tạo đơn",
    who: "Người gửi",
    body: "Người gửi nhập thông tin người nhận, địa chỉ lấy và giao, hàng hóa (khối lượng, kích thước) và chọn dịch vụ. Hệ thống tính cước, sinh mã vận đơn cùng mã QR và tự lập tuyến đi qua các kho phù hợp.",
  },
  {
    title: "Lấy hàng",
    who: "Shipper lấy hàng",
    body: "Điều phối viên phân công shipper ở kho phụ trách khu vực người gửi. Shipper đến lấy hàng, xác nhận trên ứng dụng và thu cước nếu người gửi trả tiền mặt.",
  },
  {
    title: "Nhập kho",
    who: "Nhân viên kho",
    body: "Nhân viên kho quét mã QR trên kiện để đối chiếu đúng đơn, kiểm tra tình trạng và cân nặng thực tế rồi xác nhận nhập kho.",
  },
  {
    title: "Trung chuyển",
    who: "Nhân viên kho",
    body: "Đơn đi qua các kho (kho phường, kho tỉnh, kho vùng) tới kho gần người nhận. Mỗi kho xếp kiện lên xe theo tỉnh đến, quét QR khi xuất kho; kho nhận quét QR khi nhập kho.",
  },
  {
    title: "Giao hàng",
    who: "Shipper giao hàng",
    body: "Điều phối viên phân công shipper giao tại kho đích. Shipper nhận hàng, giao cho người nhận và chụp ảnh bằng chứng; nếu thất bại sẽ ghi lý do và giao lại, tối đa 3 lần rồi hoàn về người gửi.",
  },
  {
    title: "Xác nhận và đối soát",
    who: "Người nhận, kho, điều phối viên",
    body: "Với đơn có thu hộ COD, shipper nộp tiền về kho, kho và điều phối viên xác nhận và đối soát. Các mốc giao nhận quan trọng được ghi dấu lên Blockchain để đối chiếu về sau.",
  },
] as const;

const ROLES = [
  { role: "Khách / người gửi", detail: "Tạo đơn, theo dõi hành trình, in phiếu gửi hàng." },
  { role: "Điều phối viên", detail: "Phụ trách một tỉnh: phân công shipper, xử lý ngoại lệ vận chuyển, theo dõi cảnh báo." },
  { role: "Nhân viên kho", detail: "Quét QR để nhập kho, xuất kho và nhận lại hàng giao thất bại." },
  { role: "Shipper", detail: "Lấy hàng, giao hàng, thu COD và nộp tiền." },
  { role: "Admin", detail: "Quản lý tài khoản, khu vực, bảng giá, kho và đối soát toàn hệ thống." },
] as const;

/** Trang giới thiệu cách hoạt động. */
export default function HowItWorksPage(): React.JSX.Element {
  return (
    <PublicInfoPage
      eyebrow="Cách hoạt động"
      title="Một đơn hàng đi qua DeliverTrust như thế nào."
      intro="Từ lúc tạo đơn đến khi giao xong, mỗi bước đều có người phụ trách và được ghi nhận lại để người gửi, người nhận và đội vận hành cùng theo dõi."
    >
      <section>
        <SectionTitle title="Sáu bước của một đơn hàng" />
        <ol className="space-y-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex gap-4 rounded-dt border border-dt-border bg-dt-panel p-5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-dt-yellow text-sm font-black text-dt-bg">{index + 1}</span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold">{step.title}</h3>
                  <span className="rounded-full bg-dt-panel2 px-2 py-0.5 text-[10px] text-dt-muted">{step.who}</span>
                </div>
                <p className="mt-2 text-xs leading-5 text-dt-muted">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <SectionTitle title="Ai làm gì" description="Mỗi vai trò có không gian làm việc riêng và chỉ thấy dữ liệu trong phạm vi của mình." />
        <div className="overflow-hidden rounded-dt border border-dt-border">
          {ROLES.map((item, index) => (
            <div key={item.role} className={`grid gap-1 bg-dt-panel px-5 py-4 text-xs md:grid-cols-[200px_1fr] md:gap-4 ${index > 0 ? "border-t border-dt-border" : ""}`}>
              <p className="font-semibold">{item.role}</p>
              <p className="leading-5 text-dt-muted">{item.detail}</p>
            </div>
          ))}
        </div>
      </section>
    </PublicInfoPage>
  );
}
