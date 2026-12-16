// Trang giới thiệu tính năng.

import type { Metadata } from "next";
import {
  Bell,
  Calculator,
  Camera,
  FileCheck2,
  MapPin,
  PackageCheck,
  QrCode,
  Route,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { InfoCard, PublicInfoPage, SectionTitle } from "@/components/layout/public-info-page";

/** Tiêu đề và mô tả trang. */
export const metadata: Metadata = {
  title: "Tính năng | DeliverTrust",
  description: "Các tính năng chính của DeliverTrust: gửi hàng, tính cước, theo dõi từng chặng, quét QR tại kho, COD và xác minh Blockchain.",
};

/** Trang giới thiệu tính năng. */
export default function FeaturesPage(): React.JSX.Element {
  return (
    <PublicInfoPage
      eyebrow="Tính năng"
      title="Quản lý giao nhận rõ ràng từ lúc gửi đến lúc nhận."
      intro="DeliverTrust phục vụ người gửi, người nhận và đội ngũ vận hành trên cùng một hệ thống, để mỗi đơn hàng đều có mã, có hành trình và có người chịu trách nhiệm ở từng bước."
    >
      <section>
        <SectionTitle title="Dành cho người gửi và người nhận" />
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <InfoCard icon={<PackageCheck size={18} />} title="Gửi hàng không cần tài khoản">
            Điền thông tin giao nhận và xác thực email bằng mã OTP là tạo được đơn. Có thể dùng mã OTP để xem lại các đơn đã gửi.
          </InfoCard>
          <InfoCard icon={<Calculator size={18} />} title="Cước phí tự động, minh bạch">
            Cước tính theo khu vực lấy và giao, khối lượng và kích thước kiện hàng (có quy đổi theo thể tích), kèm phụ phí khu vực nếu có. Biết trước phí trước khi tạo đơn.
          </InfoCard>
          <InfoCard icon={<MapPin size={18} />} title="Chọn địa chỉ trên bản đồ">
            Nhập địa chỉ rồi ghim vị trí trên bản đồ để người lấy và giao hàng tìm đúng nơi.
          </InfoCard>
          <InfoCard icon={<QrCode size={18} />} title="Mỗi đơn một mã QR và mã vận đơn">
            Hệ thống tạo mã vận đơn và mã QR duy nhất cho từng đơn, có phiếu gửi hàng in được để dán lên kiện.
          </InfoCard>
          <InfoCard icon={<Route size={18} />} title="Theo dõi từng chặng">
            Xem đơn đang ở bước nào: lấy hàng, nhập kho, trung chuyển giữa các kho, giao hàng. Tra cứu công khai chỉ hiện thông tin trạng thái, không lộ thông tin liên hệ.
          </InfoCard>
          <InfoCard icon={<Wallet size={18} />} title="Thu hộ COD và thanh toán cước">
            Người gửi chọn người trả cước và hình thức thanh toán. Tiền COD được thu khi giao và theo dõi riêng khỏi cước vận chuyển.
          </InfoCard>
        </div>
      </section>

      <section>
        <SectionTitle title="Dành cho đội ngũ vận hành" description="Mỗi vai trò chỉ thấy và thao tác đúng phạm vi của mình." />
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <InfoCard icon={<Camera size={18} />} title="Quét QR tại kho">
            Nhân viên kho quét mã QR trên kiện để đối chiếu đúng đơn trước khi nhập kho, và xếp hàng theo tỉnh đến khi xuất kho.
          </InfoCard>
          <InfoCard icon={<Users size={18} />} title="Phân công và giới hạn tải">
            Điều phối viên phân công shipper lấy hàng và giao hàng; mỗi shipper có giới hạn số đơn mỗi ngày để tránh quá tải.
          </InfoCard>
          <InfoCard icon={<Bell size={18} />} title="Cảnh báo vận hành">
            Hệ thống phát hiện đơn trễ hạn hoặc bị giữ quá lâu và nhắc lại cho điều phối viên cho tới khi được xử lý.
          </InfoCard>
          <InfoCard icon={<PackageCheck size={18} />} title="Giao hàng có bằng chứng">
            Shipper xác nhận lấy hàng và giao hàng trên ứng dụng, đính kèm ảnh bằng chứng và ghi lý do khi giao không thành công.
          </InfoCard>
          <InfoCard icon={<FileCheck2 size={18} />} title="Đối soát COD và nộp tiền">
            Theo dõi tiền thu hộ từ shipper đến kho, điều phối viên và Admin, có phiếu nộp tiền và đối soát.
          </InfoCard>
          <InfoCard icon={<ShieldCheck size={18} />} title="Xác minh bằng Blockchain">
            Một số mốc giao nhận được ghi dấu vân tay lên Blockchain để đối chiếu và phát hiện dữ liệu bị sửa.
          </InfoCard>
        </div>
      </section>
    </PublicInfoPage>
  );
}
