// Xuất một phần giao diện thành file PDF.

"use client";

/** Kích thước giấy A4 (mm). */
const A4 = { width: 210, height: 297 };
import type { jsPDF as JsPdfDocument } from "jspdf";
/** Lề giấy (mm). */
const MARGIN_MM = 8;

/**
 * Lưu một khối trên trang (hóa đơn, phiếu gửi hàng) thành tệp PDF tải về máy.
 * Khối được chụp thành ảnh rồi đặt vào PDF nên tiếng Việt hiển thị đúng mà không cần nhúng phông chữ.
 * Thư viện chỉ được tải khi người dùng bấm nút.
 *  - "a4": đặt vừa một trang A4 (thu nhỏ nếu nội dung dài hơn trang).
 *  - "label": trang rộng 100 mm, cao theo nội dung (khổ phiếu dán kiện).
 */
async function buildPdf(element: HTMLElement, format: "a4" | "label"): Promise<JsPdfDocument> {
  const [{ toJpeg }, { jsPDF }] = await Promise.all([import("html-to-image"), import("jspdf")]);
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  if (!width || !height) throw new Error("Không có nội dung để lưu.");
  // Dùng JPEG để tệp nhỏ (đính kèm email được), chất lượng vẫn đủ rõ cho chữ và mã vạch.
  const image = await toJpeg(element, { quality: 0.92, pixelRatio: 2, backgroundColor: "#ffffff", width, height, style: { margin: "0", boxShadow: "none" } });

  if (format === "label") {
    const pageWidth = 100;
    const pageHeight = (height / width) * pageWidth;
    const pdf = new jsPDF({ unit: "mm", format: [pageWidth, pageHeight], orientation: pageHeight >= pageWidth ? "portrait" : "landscape" });
    pdf.addImage(image, "JPEG", 0, 0, pageWidth, pageHeight);
    return pdf;
  }

  const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
  const scale = Math.min((A4.width - MARGIN_MM * 2) / width, (A4.height - MARGIN_MM * 2) / height);
  const drawWidth = width * scale;
  pdf.addImage(image, "JPEG", (A4.width - drawWidth) / 2, MARGIN_MM, drawWidth, height * scale);
  return pdf;
}

/** Chụp phần tử và tải về dạng PDF. */
export async function downloadElementAsPdf(element: HTMLElement, fileName: string, format: "a4" | "label"): Promise<void> {
  (await buildPdf(element, format)).save(fileName);
}

/** Nội dung PDF dạng base64 để gửi kèm email. */
export async function elementAsPdfBase64(element: HTMLElement, format: "a4" | "label"): Promise<string> {
  const uri = (await buildPdf(element, format)).output("datauristring");
  return uri.slice(uri.indexOf("base64,") + "base64,".length);
}
