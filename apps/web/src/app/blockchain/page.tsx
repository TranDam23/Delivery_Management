// Trang giới thiệu việc đối chiếu trên blockchain.

import type { Metadata } from "next";
import { CheckCircle2, FileCheck2, Lock, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { InfoCard, PublicInfoPage, SectionTitle } from "@/components/layout/public-info-page";

/** Tiêu đề và mô tả trang. */
export const metadata: Metadata = {
  title: "Blockchain | DeliverTrust",
  description: "DeliverTrust ghi dấu vân tay các mốc giao nhận lên Blockchain để đối chiếu và phát hiện dữ liệu không khớp.",
};

const MILESTONES = [
  "Tạo đơn",
  "Đã lấy hàng (hoặc lấy hàng không thành công)",
  "Nhập kho",
  "Đang trung chuyển",
  "Đang giao hàng",
  "Giao thành công hoặc giao không thành công",
  "Bắt đầu hoàn hàng và đã hoàn về người gửi",
  "Người nhận xác nhận đã nhận hàng",
  "Hủy đơn",
] as const;

const RESULTS = [
  { label: "Đã xác minh", tone: "text-dt-green", detail: "Dữ liệu hiện tại của hệ thống khớp với bản ghi đã lưu trên Blockchain." },
  { label: "Có điểm chưa khớp", tone: "text-red-300", detail: "Dữ liệu của một mốc đã khác so với lúc ghi. Cần kiểm tra lại với đơn vị vận hành." },
  { label: "Chưa thể xác minh đầy đủ", tone: "text-dt-yellow", detail: "Chưa kết nối được dịch vụ Blockchain, hoặc mốc đó chưa được ghi. Có thể thử lại sau." },
] as const;

/** Trang giới thiệu việc đối chiếu trên blockchain. */
export default function BlockchainPage(): React.JSX.Element {
  return (
    <PublicInfoPage
      eyebrow="Blockchain"
      title="Đối chiếu được các mốc giao nhận."
      intro="Một số mốc quan trọng của đơn hàng được ghi dấu vân tay lên Blockchain. Nhờ đó, nếu dữ liệu sau này bị sửa, hệ thống phát hiện được điểm không khớp."
    >
      <section>
        <SectionTitle title="Hoạt động như thế nào" />
        <div className="grid gap-4 md:grid-cols-3">
          <InfoCard icon={<FileCheck2 size={18} />} title="1. Mốc giao nhận phát sinh">
            Khi đơn đạt một mốc (ví dụ nhập kho hay giao thành công), hệ thống tạo bản ghi sự kiện gồm thời gian, người thực hiện và dữ liệu liên quan.
          </InfoCard>
          <InfoCard icon={<Lock size={18} />} title="2. Chỉ ghi dấu vân tay">
            Hệ thống băm dữ liệu sự kiện (keccak256) thành một chuỗi mã. Blockchain chỉ lưu mã vận đơn, loại sự kiện, người thực hiện, thời điểm và chuỗi mã này, không lưu tên, số điện thoại hay địa chỉ.
          </InfoCard>
          <InfoCard icon={<CheckCircle2 size={18} />} title="3. Đối chiếu khi tra cứu">
            Khi xem đơn, hệ thống băm lại dữ liệu hiện có và so với chuỗi mã trên Blockchain. Khớp nghĩa là dữ liệu chưa bị thay đổi kể từ lúc ghi.
          </InfoCard>
        </div>
      </section>

      <section>
        <SectionTitle title="Các mốc được ghi" description="Không phải mọi thao tác nhỏ đều được ghi, chỉ những mốc có ý nghĩa về trách nhiệm giao nhận." />
        <ul className="grid gap-2 sm:grid-cols-2">
          {MILESTONES.map((item) => (
            <li key={item} className="flex items-start gap-2 rounded-dt border border-dt-border bg-dt-panel px-4 py-3 text-xs">
              <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-dt-green" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <SectionTitle title="Kết quả đối chiếu bạn có thể thấy" description="Hiển thị ở trang tra cứu vận đơn." />
        <div className="overflow-hidden rounded-dt border border-dt-border">
          {RESULTS.map((item, index) => (
            <div key={item.label} className={`grid gap-1 bg-dt-panel px-5 py-4 text-xs md:grid-cols-[220px_1fr] md:gap-4 ${index > 0 ? "border-t border-dt-border" : ""}`}>
              <p className={`font-semibold ${item.tone}`}>{item.label}</p>
              <p className="leading-5 text-dt-muted">{item.detail}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-dt border border-dt-yellow/30 bg-dt-yellow/5 p-5">
        <div className="flex items-center gap-2"><ShieldAlert size={18} className="text-dt-yellow" /><h2 className="text-sm font-semibold">Cần hiểu đúng về giới hạn</h2></div>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-xs leading-5 text-dt-muted">
          <li>Blockchain là lớp kiểm tra bổ sung, không thay thế việc xác nhận giao nhận thực tế bằng ảnh, chữ ký và quy trình tại kho.</li>
          <li>Hệ thống hiện dùng mạng thử nghiệm Polygon Amoy phục vụ khóa luận tốt nghiệp, chưa phải mạng chính thức.</li>
          <li>Việc ghi lên Blockchain có thể chậm hơn thao tác thực tế vài phút, nên mốc mới có thể tạm hiện &quot;chưa thể xác minh đầy đủ&quot;.</li>
        </ul>
      </section>

      <div>
        <Link href="/tra-cuu" className="inline-flex items-center gap-2 text-xs font-medium text-dt-yellow hover:text-amber-200">Tra cứu một vận đơn để xem đối chiếu →</Link>
      </div>
    </PublicInfoPage>
  );
}
