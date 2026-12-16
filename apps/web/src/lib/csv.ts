// Tạo file CSV để tải về.

import { NextResponse } from "next/server";

/** Một ô CSV: bọc dấu nháy kép khi có dấu phẩy, xuống dòng hoặc nháy kép; chặn chèn công thức khi mở bằng Excel. */
function escapeCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  // Ô bắt đầu bằng = + - @ bị Excel hiểu là công thức (CSV injection): thêm dấu nháy đơn phía trước.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Nội dung CSV phân tách bằng dấu phẩy, có BOM UTF-8 để Excel đọc đúng tiếng Việt. */
export function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  /** Ghép tiêu đề và dữ liệu thành các dòng CSV. */
  const lines = [headers, ...rows].map((row) => row.map(escapeCell).join(","));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Phản hồi tải về tệp CSV (UTF-8 có BOM để Excel hiển thị đúng tiếng Việt). */
export function csvResponse(filename: string, content: string): NextResponse {
  return new NextResponse(content, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** Tên tệp theo ngày giờ Việt Nam, ví dụ don-hang-20261126-0930.csv. */
export function exportFilename(prefix: string, now = new Date()): string {
  const local = new Date(now.getTime() + 7 * 60 * 60 * 1000).toISOString();
  return `${prefix}-${local.slice(0, 10).replace(/-/g, "")}-${local.slice(11, 16).replace(":", "")}.csv`;
}
