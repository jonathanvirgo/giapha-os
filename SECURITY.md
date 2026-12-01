# Chính sách bảo mật (Security Policy)

Gia Phả OS là ứng dụng tự lưu trữ (self-hosted): mỗi gia đình tự vận hành bản cài đặt và giữ toàn bộ dữ liệu của mình. Vui lòng báo lỗi bảo mật riêng tư để kịp khắc phục trước khi công khai chi tiết.

## Báo cáo lỗ hổng bảo mật

Mở tab **Security** → **Report a vulnerability** trên GitHub repository để báo cáo riêng tư. **Không** mở issue công khai hoặc pull request cho lỗ hổng bảo mật.

Vui lòng cung cấp phiên bản bị ảnh hưởng (`package.json`), các bước tái hiện và mức độ tác động; chỉ sử dụng dữ liệu giả.

## Không bao giờ chia sẻ thông tin nhạy cảm

- Không bao giờ đưa `.env`, `.env.local`, `GO_API_KEY`, SSH key triển khai (`VPS3_SSH_KEY`), thông tin kết nối MySQL, IP/domain hạ tầng nội bộ hay cookie phiên `giapha_auth_token` vào issue, PR, ảnh chụp màn hình, log hoặc commit.
- Không giữ thông tin migration tạm (`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`) sau khi đã chuyển dữ liệu xong.
- Nếu nghi ngờ lộ khóa hoặc mật khẩu, hãy xoay vòng (rotate) ngay lập tức trên máy chủ / dịch vụ tương ứng và cập nhật lại nơi triển khai.
- Không đăng tải dữ liệu thật của thành viên dòng họ (đó là dữ liệu cá nhân).

## Phiên bản được hỗ trợ

Chỉ phiên bản mới nhất trên nhánh đang duy trì (`mysql-go-api`) nhận các bản vá bảo mật. Xem hướng dẫn cập nhật tại [docs/vi/nang-cap.md](docs/vi/nang-cap.md).
