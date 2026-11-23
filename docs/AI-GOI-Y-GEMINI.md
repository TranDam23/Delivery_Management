# Gợi ý AI cho điều phối (Gemini)

Trang **Gợi ý AI** (menu của điều phối viên và admin) dự đoán nguy cơ giao trễ cho các đơn đang vận chuyển, kiểm tra tiến độ chặng giao cuối và đề xuất thứ tự nên xử lý.

- Chỉ là **gợi ý**. Trang chỉ đọc dữ liệu, không đổi trạng thái đơn, không phân công, không gửi thông báo.
- Hoạt động theo hai tầng. Tầng quy tắc (`lib/ai/delivery-risk-rules.ts`) luôn chạy và chấm điểm 0 đến 100 dựa trên hạn giao, tiến độ chặng, số lần giao thất bại, thời gian không cập nhật. Tầng AI (Gemini) nhận 20 đơn có điểm cao nhất để lập luận và đề xuất bằng tiếng Việt.
- **Chưa có khóa Gemini hoặc Gemini lỗi thì trang vẫn hiển thị** đánh giá theo quy tắc, kèm ghi chú.
- Điều phối viên chỉ thấy đơn trong kho/tỉnh phụ trách, admin thấy toàn hệ thống.

## Dữ liệu gửi cho Gemini

Chỉ gửi số liệu **ẩn danh**: mã tham chiếu tạm (`O1`, `O2`...), trạng thái, loại dịch vụ, số giờ còn lại tới hạn, số giờ chưa cập nhật, trạng thái chặng giao cuối, số lần thất bại, nhóm giá trị COD (không có số tiền chính xác). **Không gửi** mã vận đơn, tên, số điện thoại, địa chỉ, email.

## Lấy khóa Gemini (miễn phí)

1. Mở https://aistudio.google.com/apikey và đăng nhập bằng tài khoản Google.
2. Bấm **Create API key**. Nếu được hỏi, chọn một project có sẵn hoặc để hệ thống tạo project mới.
3. Copy khóa (chuỗi bắt đầu bằng `AIza`). Không đưa khóa vào mã nguồn, không chụp màn hình gửi người khác.
4. Gói miễn phí có giới hạn số yêu cầu mỗi phút và mỗi ngày tính theo project. Xem bảng giới hạn hiện hành tại https://ai.google.dev/gemini-api/docs/rate-limits . Mỗi lần phân tích chỉ tốn một yêu cầu, và kết quả được lưu tạm 5 phút.

Lưu ý: với gói miễn phí, điều khoản hiện hành của Google cho phép dùng nội dung gửi lên để cải thiện sản phẩm. Đó là lý do hệ thống chỉ gửi dữ liệu ẩn danh. Hãy đọc điều khoản trên trang AI Studio nếu báo cáo của bạn có nhắc đến quyền riêng tư.

## Cấu hình

| Biến | Bắt buộc | Ý nghĩa |
|---|---|---|
| `GEMINI_API_KEY` | có | Khóa lấy ở bước trên. Chỉ dùng phía server |
| `GEMINI_MODEL` | không | Tên model, ví dụ `gemini-3.1-flash-lite`. Bỏ trống thì thử lần lượt `gemini-3.1-flash-lite`, `gemini-flash-lite-latest`, `gemini-3.5-flash` |

Trên Vercel: Project → Settings → Environment Variables → thêm `GEMINI_API_KEY` cho môi trường Production (nên tick Sensitive) → **Redeploy**. Khi chạy local: thêm vào `apps/web/.env.local`.

Tên model Google đổi theo thời gian. Nếu trang báo "không kết nối được Gemini" dù khóa đúng, mở https://ai.google.dev/gemini-api/docs/models xem tên model hiện hành rồi đặt vào `GEMINI_MODEL`.

## Kiểm tra

1. Đăng nhập điều phối viên hoặc admin, mở **Gợi ý AI**.
2. Có ô **Tóm tắt từ AI** và mỗi đơn có nhãn "Đánh giá bởi AI" là Gemini đang hoạt động.
3. Chỉ thấy "Đánh giá theo quy tắc" kèm ghi chú vàng là chưa có khóa hoặc Gemini lỗi. Log của Vercel (Logs, tìm `Gemini delivery-risk analysis failed`) cho biết lý do.
4. Nút **Phân tích lại** bỏ qua bộ nhớ đệm, tối đa 10 lần trong 10 phút cho mỗi người.
