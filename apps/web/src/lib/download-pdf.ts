"use client";

const A4 = { width: 210, height: 297 };
const MARGIN_MM = 8;

/**
 * Lưu một khối trên trang (hóa đơn, phiếu gửi hàng) thành tệp PDF tải về máy.
 * Khối được chụp thành ảnh rồi đặt vào PDF nên tiếng Việt hiển thị đúng mà không cần nhúng phông chữ.
 * Thư viện chỉ được tải khi người dùng bấm nút.
 *  - "a4": đặt vừa một trang A4 (thu nhỏ nếu nội dung dài hơn trang).
 *  - "label": trang rộng 100 mm, cao theo nội dung (khổ phiếu dán kiện).
 */
export async function downloadElementAsPdf(element: HTMLElement, fileName: string, format: "a4" | "label"): Promise<void> {
  const [{ toPng }, { jsPDF }] = await Promise.all([import("html-to-image"), import("jspdf")]);
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  if (!width || !height) throw new Error("Không có nội dung để lưu.");
  const image = await toPng(element, { pixelRatio: 2, backgroundColor: "#ffffff", width, height, style: { margin: "0", boxShadow: "none" } });

  if (format === "label") {
    const pageWidth = 100;
    const pageHeight = (height / width) * pageWidth;
    const pdf = new jsPDF({ unit: "mm", format: [pageWidth, pageHeight], orientation: pageHeight >= pageWidth ? "portrait" : "landscape" });
    pdf.addImage(image, "PNG", 0, 0, pageWidth, pageHeight);
    pdf.save(fileName);
    return;
  }

  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const scale = Math.min((A4.width - MARGIN_MM * 2) / width, (A4.height - MARGIN_MM * 2) / height);
  const drawWidth = width * scale;
  pdf.addImage(image, "PNG", (A4.width - drawWidth) / 2, MARGIN_MM, drawWidth, height * scale);
  pdf.save(fileName);
}
