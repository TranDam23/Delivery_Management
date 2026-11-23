# HƯỚNG DẪN CẤU HÌNH BLOCKCHAIN WORKER TỰ ĐỘNG

**Dự án:** Delivery Management (DeliverTrust)  
**Môi trường:** Production – Vercel  
**Blockchain:** Polygon Amoy Testnet  
**Repository:** https://github.com/TranDam23/Delivery_Management

## 1. Mục tiêu

Cấu hình hệ thống để các sự kiện giao nhận hàng hóa được tự động ghi lên Blockchain, không cần Admin bấm **Dispatch thủ công** hoặc lập trình viên gọi API bằng `curl`.

Quy trình mong muốn:

1. Người dùng tạo đơn hoặc nhân viên cập nhật trạng thái giao nhận.
2. Backend ghi sự kiện vào bảng `blockchain_events` trong PostgreSQL với trạng thái `pending`.
3. Blockchain Worker xử lý các sự kiện đang chờ.
4. Worker gửi giao dịch lên Smart Contract trên Polygon Amoy.
5. Worker đối soát transaction receipt và cập nhật trạng thái `confirmed`.
6. GitHub Actions gọi Worker định kỳ để tiếp tục xử lý các sự kiện chưa hoàn tất.

**Tình trạng hiện tại:**
- Blockchain Worker đã chạy thành công trên localhost.
- Đã kiểm thử gửi giao dịch và đối soát thành công trên Polygon Amoy.
- Workflow `.github/workflows/blockchain-worker.yml` đã được merge vào `main`.
- GitHub Actions chạy thủ công bị thất bại vì chưa có secret `APP_URL`.
- Cấu hình Blockchain trên Vercel chưa được xác minh.

## 2. Cấu hình GitHub Actions Secrets

Truy cập:

https://github.com/TranDam23/Delivery_Management/settings/secrets/actions

Vào **Repository secrets → New repository secret**.

Cần có hai secret:

| Name | Value |
|---|---|
| `APP_URL` | `https://delivery-management-blush.vercel.app` |
| `BLOCKCHAIN_WORKER_SECRET` | Chuỗi bí mật mạnh dùng để xác thực Worker |

Lưu ý:
- `APP_URL` phải là địa chỉ production, không phải localhost.
- `BLOCKCHAIN_WORKER_SECRET` phải trùng với biến tương ứng trên Vercel.
- Không đưa giá trị secret vào source code, commit, ảnh chụp màn hình hoặc tài liệu công khai.

## 3. Cấu hình Vercel Environment Variables

Truy cập Vercel → Project **Delivery Management** → **Settings → Environment Variables**.

Kiểm tra hoặc bổ sung:

| Environment Variable | Giá trị |
|---|---|
| `BLOCKCHAIN_WORKER_SECRET` | Trùng với GitHub Actions |
| `BLOCKCHAIN_WRITE_ENABLED` | `true` |
| `BLOCKCHAIN_MANUAL_DISPATCH_ONLY` | `false` |

Đồng thời kiểm tra các biến cần thiết để Blockchain Worker hoạt động:

- RPC URL của Polygon Amoy.
- Private key của ví operator dùng ký giao dịch.
- Địa chỉ Smart Contract đã triển khai.
- Chain ID / network nếu ứng dụng yêu cầu.
- Supabase URL và service role key cần thiết để đọc, cập nhật bảng `blockchain_events`.

**Quan trọng:** Kiểm tra tên biến chính xác trong source code hoặc `.env.example`, không tự tạo tên biến theo suy đoán.

Yêu cầu bảo mật:
- Private key chỉ được lưu trong biến môi trường phía server.
- Không sử dụng biến `NEXT_PUBLIC_` cho private key hoặc worker secret.
- Ví operator phải có POL testnet để thanh toán phí giao dịch.
- Đảm bảo địa chỉ Smart Contract và RPC cùng thuộc Polygon Amoy.
- Không bật ghi Blockchain nếu cấu hình mạng hoặc ví chưa chính xác.

## 4. Kiểm tra phiên bản Production

Xác nhận Vercel production đang chạy code mới nhất từ nhánh `main`, bao gồm:

- API `POST /api/internal/blockchain/process-pending`.
- Logic dispatch sự kiện Blockchain.
- Logic reconcile transaction receipt.
- Các cơ chế kiểm tra thứ tự sự kiện và chống gửi trùng.

Sau khi thêm hoặc sửa Environment Variables, thực hiện redeploy production nếu cần để phiên bản đang chạy nhận cấu hình mới.

Kiểm tra deployment thành công và ứng dụng vẫn hoạt động bình thường.

## 5. Kiểm thử GitHub Actions Worker

Truy cập:

https://github.com/TranDam23/Delivery_Management/actions/workflows/blockchain-worker.yml

Thực hiện:

1. Chọn **Run workflow**.
2. Chọn branch `main`.
3. Chạy workflow.
4. Mở job `process-pending`.
5. Kiểm tra log của bước **Reconcile and dispatch pending Blockchain event**.

Kết quả mong đợi:

- Workflow hoàn thành với trạng thái `Success`.
- API Worker trả HTTP thành công.
- Worker có thể reconcile giao dịch `submitting` hoặc dispatch sự kiện `pending` đủ điều kiện.
- Không xuất hiện lỗi `APP_URL`, `401 Unauthorized`, `403 Forbidden` hoặc lỗi cấu hình Blockchain.

Lưu ý: Workflow thành công không nhất thiết có nghĩa đã gửi giao dịch. Cần kiểm tra JSON phản hồi và database.

## 6. Kiểm thử chạy tự động theo lịch

Workflow hiện được thiết kế chạy định kỳ khoảng 5 phút/lần bằng GitHub Actions cron.

Thực hiện:

1. Không bấm Run workflow thủ công.
2. Chờ GitHub Actions tự kích hoạt workflow có Event là `schedule`.
3. Kiểm tra trạng thái workflow và log.
4. Kiểm tra bảng `blockchain_events` trong Supabase.
5. Xác minh các sự kiện lần lượt chuyển từ `pending` → `submitting` → `confirmed`.
6. Kiểm tra transaction hash trên PolygonScan.

Lưu ý:
- GitHub Actions cron không đảm bảo chạy đúng từng phút.
- Mỗi lần gọi, worker lặp gửi và đối soát trong khoảng 25 giây nên có thể xử lý nhiều sự kiện.
- GitHub Actions cron chạy rất thưa trên repo private (có khi vài giờ một lần). Nên dùng mục 11 để chạy mỗi phút.
- Các sự kiện phải tuân thủ thứ tự xử lý theo logic của hệ thống.

## 7. SQL kiểm tra kết quả

Chạy trong Supabase SQL Editor:

```sql
SELECT
    o.tracking_code,
    be.event_type,
    be.tx_status,
    be.transaction_hash,
    be.block_number,
    be.created_at
FROM public.blockchain_events be
JOIN public.orders o ON o.id = be.order_id
WHERE o.tracking_code = 'DH20261119A65BFE'
ORDER BY be.created_at ASC;
```

Đơn hàng kiểm thử hiện có một sự kiện `ORDER_CREATED` đã `confirmed` và sáu sự kiện giao nhận đang `pending`.

Mục tiêu là xác nhận Worker tự động xử lý tiếp các sự kiện này mà không cần Dispatch thủ công.

## 8. Checklist nghiệm thu

- [ ] GitHub Actions có `APP_URL`.
- [ ] GitHub Actions có `BLOCKCHAIN_WORKER_SECRET`.
- [ ] Vercel có `BLOCKCHAIN_WORKER_SECRET` trùng khớp.
- [ ] Vercel có `BLOCKCHAIN_WRITE_ENABLED=true`.
- [ ] Vercel có `BLOCKCHAIN_MANUAL_DISPATCH_ONLY=false`.
- [ ] RPC, ví operator, contract và Supabase được cấu hình chính xác.
- [ ] Production đã nhận các biến môi trường mới.
- [ ] Chạy thủ công GitHub Actions thành công.
- [ ] GitHub Actions tự chạy theo lịch `schedule`.
- [ ] Worker tự gửi sự kiện `pending`.
- [ ] Worker tự đối soát giao dịch `submitting`.
- [ ] Database cập nhật `confirmed` đúng với Blockchain.
- [ ] Không cần Admin bấm Dispatch thủ công.

## 9. Tiêu chí hoàn thành

Chức năng Blockchain tự động được xem là hoàn thành khi:

**Người dùng thao tác giao nhận → Backend lưu sự kiện → Worker tự gửi giao dịch → Blockchain xác nhận → Database tự cập nhật `confirmed`.**

Toàn bộ quá trình phải hoạt động mà không cần lập trình viên gọi `curl` hoặc Admin bấm Dispatch thủ công.

**Ghi chú:** Không cần viết lại Smart Contract hay thay đổi kiến trúc hiện tại nếu các bước cấu hình và kiểm thử trên đều đạt. Nếu có lỗi, ưu tiên kiểm tra log GitHub Actions và Vercel trước khi sửa code.

## 10. Event vẫn ở trạng thái "Chờ gửi"

Worker chỉ gửi một event mỗi lượt xử lý, và một event chỉ được gửi khi **mọi event trước đó của cùng đơn đã confirmed**. Vì vậy hàng đợi đi theo từng bước: gửi event, chờ receipt, đối soát thành confirmed, rồi mới tới event kế tiếp. Từ bản cập nhật này mỗi lượt cron lặp các bước đó trong khoảng 25 giây (gửi, chờ 3 giây, đối soát, gửi tiếp), nên một lượt có thể đẩy hết nhiều event thay vì một event mỗi 5 phút. Các bước kiểm tra an toàn không thay đổi.

Nếu hàng đợi vẫn không giảm, kiểm tra theo thứ tự:

1. **Vercel**: `BLOCKCHAIN_WRITE_ENABLED=true` và `BLOCKCHAIN_MANUAL_DISPATCH_ONLY=false`. Để `true` ở biến thứ hai thì cả worker lẫn đẩy tức thì đều dừng (worker trả HTTP 409).
2. **GitHub Actions**: workflow "Blockchain Worker" có đang chạy theo lịch không (tab Actions), và hai secret `APP_URL`, `BLOCKCHAIN_WORKER_SECRET` đã có. Xem log lượt chạy gần nhất để biết trạng thái worker trả về.
3. **Có event SUBMITTING bị kẹt**: trên trang Blockchain của admin, nếu thẻ SUBMITTING lớn hơn 0 thì worker chỉ đối soát chứ không gửi thêm (trạng thái `reconciliation_required`). Dùng nút đối soát trong mục bảo trì. Event submitting không có transaction hash: worker tự hỏi contract (isEventRecorded); contract chưa ghi thì tự đưa về pending, đã ghi thì trang Blockchain hiện khối "Event bị kẹt" để dán transaction hash từ PolygonScan.
4. **Ví không có quyền ghi**: trang Blockchain hiện isOperator: Không và owner: Không. Ví owner của contract gọi setOperator(địa chỉ ví, true), hoặc dùng đúng private key của ví đã deploy.
5. **Ví không đủ POL** trên Polygon Amoy: dùng khối kiểm tra ví trong trang Blockchain.

## 11. Chạy worker mỗi phút bằng Supabase pg_cron (miễn phí, không cần GitHub)

GitHub Actions cron là "best effort": trên repo private lịch có thể bị trễ hàng giờ. Để worker chạy đều mỗi phút, để chính Supabase gọi endpoint:

1. Supabase Dashboard → **Database** → **Extensions** → bật `pg_cron` và `pg_net`.
2. Vào **SQL Editor**, thay `<SECRET>` bằng đúng giá trị `BLOCKCHAIN_WORKER_SECRET` trên Vercel rồi chạy:

```sql
select cron.schedule(
  'blockchain-worker',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://delivery-management-blush.vercel.app/api/internal/blockchain/process-pending',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-blockchain-worker-secret', '<SECRET>'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);
```

3. Kiểm tra sau 1 đến 2 phút:

```sql
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
select status_code, left(content::text, 300) as content, created from net._http_response order by created desc limit 5;
```

`status_code` 200 và `content` có `"success":true` là đang chạy. Mã 401 là sai secret, 409 là `BLOCKCHAIN_MANUAL_DISPATCH_ONLY` còn `true`, 503 là Vercel thiếu `BLOCKCHAIN_WORKER_SECRET`.

4. Tắt khi cần: `select cron.unschedule('blockchain-worker');`

Lưu ý: secret nằm trong định nghĩa job (bảng `cron.job`), chỉ người có quyền truy cập database mới đọc được. Workflow GitHub có thể giữ làm dự phòng; hai nơi cùng gọi không gây gửi trùng vì các khóa gửi và contract chặn eventId trùng.
