/** Bảng dữ liệu dùng chung cho xuất Excel và PDF. */
export interface ExportColumn {
  header: string;
  /** Độ rộng cột trong Excel, tính theo ký tự. */
  width?: number;
  /** Căn phải cho cột số. */
  align?: "left" | "right";
}

export type ExportCell = string | number | null;

export interface ExportTable {
  /** Tên sheet Excel (tối đa 31 ký tự, không chứa : \ / ? * [ ]). */
  name: string;
  title: string;
  columns: ExportColumn[];
  rows: ExportCell[][];
}

export function safeSheetName(name: string): string {
  return name.replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 31) || "Sheet";
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Ô bắt đầu bằng = + - @ bị Excel coi là công thức; thêm dấu nháy để giữ nguyên là văn bản. */
export function neutralizeFormula(value: ExportCell): ExportCell {
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(value)) return `'${value}`;
  return value;
}

export function fileStamp(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/** Dựng HTML bảng để in hoặc lưu PDF. Mọi giá trị đều được escape. */
export function tablesToPrintHtml(heading: string, subtitle: string, tables: ExportTable[]): string {
  const sections = tables.map((table) => {
    const head = table.columns.map((column) => `<th style="text-align:${column.align ?? "left"}">${escapeHtml(column.header)}</th>`).join("");
    const body = table.rows.map((row) => `<tr>${row.map((cell, index) => `<td style="text-align:${table.columns[index]?.align ?? "left"}">${escapeHtml(cell === null ? "" : String(cell))}</td>`).join("")}</tr>`).join("");
    return `<h2>${escapeHtml(table.title)}</h2><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  }).join("");
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(heading)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:24px;font-size:11px}
  h1{font-size:18px;margin:0 0 4px} h2{font-size:13px;margin:20px 0 6px} p{margin:0 0 8px;color:#555}
  table{width:100%;border-collapse:collapse} th,td{border:1px solid #bbb;padding:4px 6px;vertical-align:top}
  th{background:#f0f0f0} tr{page-break-inside:avoid} thead{display:table-header-group}
  @page{size:A4 landscape;margin:12mm}
</style></head><body><h1>${escapeHtml(heading)}</h1><p>${escapeHtml(subtitle)}</p>${sections}</body></html>`;
}

/** Mở hộp thoại in của trình duyệt (chọn "Lưu thành PDF" để có file PDF). */
export function printTables(heading: string, subtitle: string, tables: ExportTable[]): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    throw new Error("Trình duyệt không cho phép mở hộp thoại in.");
  }
  doc.open();
  doc.write(tablesToPrintHtml(heading, subtitle, tables));
  doc.close();
  win.addEventListener("afterprint", () => frame.remove());
  // Gỡ iframe dự phòng nếu trình duyệt không phát sự kiện afterprint.
  window.setTimeout(() => frame.remove(), 60_000);
  win.focus();
  win.print();
}

/** Tạo và tải file .xlsx. exceljs nạp động để không làm nặng các trang khác. */
export async function downloadXlsx(filename: string, tables: ExportTable[]): Promise<void> {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "DeliverTrust";
  workbook.created = new Date();
  const usedNames = new Set<string>();
  for (const table of tables) {
    const baseName = safeSheetName(table.name);
    let name = baseName;
    for (let suffix = 2; usedNames.has(name.toLowerCase()); suffix += 1) name = `${baseName.slice(0, 27)} ${suffix}`;
    usedNames.add(name.toLowerCase());
    const sheet = workbook.addWorksheet(name);
    sheet.columns = table.columns.map((column) => ({
      header: column.header,
      width: column.width ?? 18,
      style: { alignment: { horizontal: column.align ?? "left", vertical: "top", wrapText: true } },
    }));
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    for (const row of table.rows) sheet.addRow(row.map(neutralizeFormula));
  }
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
