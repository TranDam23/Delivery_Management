// Trang kết quả tra cứu công khai.

import { TrackingDetailPage } from "@/components/orders/tracking";

/** Thuộc tính của component. */
interface Props {
  params: Promise<{ trackingCode: string }>;
}

/** Trang kết quả tra cứu công khai. */
export default async function PublicTrackingDetailPage({ params }: Props): Promise<React.JSX.Element> {
  const { trackingCode } = await params;
  return (
    <main className="mx-auto min-h-screen max-w-[900px] space-y-6 px-5 py-10 text-dt-text">
      <TrackingDetailPage trackingCode={trackingCode} publicMode />
    </main>
  );
}
