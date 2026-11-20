"use client";

import { FileSpreadsheet, Printer } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { downloadXlsx, fileStamp, printTables, type ExportTable } from "@/lib/export-table";

interface ExportMenuProps {
  /** Tên file không gồm đuôi, ví dụ "danh-sach-don". */
  fileName: string;
  heading: string;
  subtitle: string;
  disabled?: boolean;
  /** Tải dữ liệu cần xuất; gọi khi người dùng bấm nút. */
  getTables: () => Promise<ExportTable[]>;
}

/** Hai nút Xuất Excel / Xuất PDF dùng chung cho danh sách đơn và thống kê. */
export function ExportMenu({ fileName, heading, subtitle, disabled, getTables }: ExportMenuProps): React.JSX.Element {
  const [busy, setBusy] = useState<"xlsx" | "pdf" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: "xlsx" | "pdf"): Promise<void> {
    setBusy(kind);
    setError(null);
    try {
      const tables = await getTables();
      if (kind === "xlsx") await downloadXlsx(`${fileName}-${fileStamp()}.xlsx`, tables);
      else printTables(heading, subtitle, tables);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Không xuất được dữ liệu.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" onClick={() => void run("xlsx")} disabled={disabled || busy !== null}><FileSpreadsheet size={14} /> {busy === "xlsx" ? "Đang xuất..." : "Xuất Excel"}</Button>
      <Button variant="secondary" onClick={() => void run("pdf")} disabled={disabled || busy !== null}><Printer size={14} /> {busy === "pdf" ? "Đang chuẩn bị..." : "Xuất PDF"}</Button>
      {error ? <span role="alert" className="text-[11px] text-red-300">{error}</span> : null}
    </div>
  );
}
