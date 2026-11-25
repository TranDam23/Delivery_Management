import { describe, expect, it } from "vitest";
import { exportFilename, toCsv } from "./csv";

describe("toCsv", () => {
  it("bắt đầu bằng BOM UTF-8 và dùng xuống dòng CRLF", () => {
    const csv = toCsv(["A", "B"], [["1", "2"]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1)).toBe("A,B\r\n1,2\r\n");
  });

  it("bọc ô có dấu phẩy, nháy kép hoặc xuống dòng", () => {
    expect(toCsv(["x"], [["a,b"], ['nói "xin chào"'], ["dòng 1\ndòng 2"]]).slice(1)).toBe('x\r\n"a,b"\r\n"nói ""xin chào"""\r\n"dòng 1\ndòng 2"\r\n');
  });

  it("chặn chèn công thức khi mở bằng Excel", () => {
    expect(toCsv(["x"], [["=SUM(A1)"], ["+1"], ["@cmd"]]).slice(1)).toBe("x\r\n'=SUM(A1)\r\n'+1\r\n'@cmd\r\n");
  });

  it("ô rỗng và null xuất ra chuỗi trống", () => {
    expect(toCsv(["x", "y"], [[null, undefined]]).slice(1)).toBe("x,y\r\n,\r\n");
  });
});

describe("exportFilename", () => {
  it("dùng ngày giờ Việt Nam", () => {
    expect(exportFilename("don-hang", new Date("2026-11-26T02:30:00Z"))).toBe("don-hang-20261126-0930.csv");
  });
});
