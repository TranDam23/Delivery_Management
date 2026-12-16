// Nghe thay đổi của database (Supabase Realtime, đọc từ nhật ký sao chép nên tắt trigger vẫn thấy)
// và yêu cầu web đối chiếu ngay đơn vừa đổi với blockchain.
// Chạy trong thư mục apps/web:  node scripts/integrity-watch.mjs [địa chỉ web]
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

for (const file of [".env.local", "../../.env.local", "../../.env"]) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const secret = process.env.CRON_SECRET;
const appUrl = (process.argv[2] ?? process.env.INTEGRITY_APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
if (!url || !serviceKey || !secret) {
  console.error("Thiếu NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY hoặc CRON_SECRET.");
  process.exit(1);
}

/** Chờ ngắn để thao tác hợp lệ trên web ghi xong các bảng liên quan rồi mới đối chiếu. */
const SETTLE_MS = 3000;
const TABLES = ["orders", "order_items", "delivery_events", "warehouse_events", "cod_transactions"];
const time = () => new Date().toLocaleTimeString("vi-VN");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function check(job) {
  await sleep(Math.max(0, job.receivedAt + SETTLE_MS - Date.now()));
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(`${appUrl}/api/internal/integrity/check`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-cron-secret": secret },
        body: JSON.stringify({ orderId: job.orderId, observed: job.observed }),
        signal: AbortSignal.timeout(60000),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = body?.data ?? body;
      if (!result?.found) return;
      const alarm = result.created + result.reopened;
      console.log(`${time()} ${job.table} đơn ${job.orderId}: ${alarm > 0 ? "CẢNH BÁO, dữ liệu lệch blockchain" : result.reverted > 0 ? "dữ liệu đã trở lại như cũ" : "không có sự cố mới"}`);
      return;
    } catch (error) {
      console.error(`${time()} Không đối chiếu được (lần ${attempt}/3): ${error.message}`);
      await sleep(attempt * 2000);
    }
  }
  console.error(`${time()} BỎ QUA đơn ${job.orderId}. Hãy quét lại ở trang Blockchain.`);
}

// Xử lý lần lượt để lần "sửa" luôn được ghi trước lần "trả lại".
let queue = Promise.resolve();
const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const channel = supabase.channel("integrity-watch");

for (const table of TABLES) {
  channel.on("postgres_changes", { event: "*", schema: "public", table }, (change) => {
    const row = change.new ?? {};
    const orderId = table === "orders" ? row.id : row.order_id;
    // Lệnh xóa chỉ phát ra khóa chính nên không biết thuộc đơn nào; lượt quét định kỳ sẽ bắt.
    if (!orderId) {
      console.warn(`${time()} ${table}: có dòng bị xóa, hãy quét lại ở trang Blockchain.`);
      return;
    }
    const job = { table, orderId, observed: table === "orders" ? row : null, receivedAt: Date.now() };
    queue = queue.then(() => check(job));
  });
}

channel.subscribe((status, error) => {
  if (status === "SUBSCRIBED") console.log(`${time()} Đang nghe thay đổi. Đối chiếu qua ${appUrl}. Nhấn Ctrl+C để dừng.`);
  else console.error(`${time()} Kết nối: ${status}${error ? ` (${error.message})` : ""}. Thay đổi trong lúc mất kết nối sẽ bị bỏ lỡ.`);
});
