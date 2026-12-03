import { describe, expect, it } from "vitest";
import { buildOverdueEmail } from "./overdue-orders";

const info = { trackingCode: "DH1", dueAt: "2026-12-01T03:00:00Z", lockDueAt: "2026-12-02T03:00:00Z", trackingUrl: "https://x.test/tra-cuu/trk_1" };

describe("buildOverdueEmail", () => {
  it("email quá hạn nêu mã đơn, giờ sẽ khóa và liên kết tra cứu", () => {
    const mail = buildOverdueEmail("overdue", info);
    expect(mail.subject).toBe("Đơn DH1 quá hạn giao");
    expect(mail.text).toContain("sẽ bị tạm khóa");
    expect(mail.text).toContain(info.trackingUrl);
    expect(mail.html).toContain("DH1");
  });

  it("email khóa đơn nói rõ đã khóa", () => {
    const mail = buildOverdueEmail("locked", { ...info, lockDueAt: null });
    expect(mail.subject).toContain("đã bị tạm khóa");
    expect(mail.text).toContain("đã bị tạm khóa");
  });

  it("thoát ký tự HTML trong nội dung", () => {
    const mail = buildOverdueEmail("overdue", { ...info, trackingCode: "<script>", trackingUrl: null });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;");
  });
});
