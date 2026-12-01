# Tài khoản và đăng nhập

[← README](../../README.md)

- Đăng ký tài khoản mới bằng email và mật khẩu khi vào web lần đầu.
- Người đăng ký đầu tiên sẽ tự động có quyền **admin** và được kích hoạt ngay.
- Các tài khoản đăng ký sau sẽ mặc định là **member** và ở trạng thái **chờ admin duyệt**.
- Phiên đăng nhập được lưu bằng JWT trong cookie `HttpOnly` (`giapha_auth_token`) cùng origin Next.js để bảo vệ token khỏi XSS.

## Phân quyền người dùng

1. **Admin (Quản trị viên)**: có toàn quyền đối với hệ thống, quản lý tài khoản người dùng (`/dashboard/users`), phê duyệt/khoá tài khoản, xem và sửa thông tin riêng tư (`person_details_private`), cài đặt gốc dòng họ.
2. **Editor (Biên soạn)**: thêm, sửa, xoá hồ sơ thành viên, quan hệ, thư viện ảnh và cài đặt gốc dòng họ.
3. **Member (Thành viên)**: xem sơ đồ gia phả, danh xưng, thống kê, thư viện ảnh; thêm, sửa, xoá sự kiện tuỳ chỉnh do chính mình tạo.

## Thông báo và duyệt tài khoản mới

Tài khoản đăng ký mới giữ trạng thái **chờ duyệt** cho tới khi admin kích hoạt. Unified Go API tự động gửi email cho admin kèm liên kết duyệt một lần (có hiệu lực 7 ngày):

- Mỗi tài khoản chỉ gửi một email khi liên kết còn hiệu lực; nếu tài khoản chờ duyệt đăng nhập lại sau khi liên kết hết hạn, hệ thống gửi email mới.
- Admin cũng có thể đăng nhập ứng dụng và duyệt trực tiếp tại **Quản lý người dùng** (`/dashboard/users`), hoặc tạo sẵn tài khoản cho người nhà mà không cần họ tự đăng ký.
- **Khoá tài khoản**: khoá một tài khoản tại **Quản lý người dùng** sẽ thu hồi ngay liên kết duyệt còn hiệu lực của tài khoản đó (bấm liên kết cũ sẽ báo đã thu hồi và không mở lại tài khoản). Tài khoản bị khoá đăng nhập lại cũng không tạo yêu cầu duyệt mới hay gửi thêm email cho admin. Muốn mở lại, admin mở khoá trong **Quản lý người dùng**.

### Cấu hình gửi email thông báo & quên mật khẩu

Việc gửi email duyệt tài khoản và đặt lại mật khẩu do **Unified Go API** (`common.SendSystemEmail`) đảm nhiệm. Trong file `.env` của Unified Go API, cần cấu hình:

- `GIAPHA_APP_URL`: URL công khai của trang Gia Phả (ví dụ `https://giapha.yourdomain.com`) để sinh đúng link duyệt tài khoản và link đặt lại mật khẩu.
- `GIAPHA_SITE_NAME`: tên gia phả hiển thị trong tiêu đề/nội dung email.
- `ADMIN_NOTIFICATION_EMAIL` _(tuỳ chọn)_: danh sách email admin nhận thông báo (ngăn cách bằng dấu phẩy). Nếu để trống, hệ thống tự gửi tới email của các tài khoản admin đang hoạt động.
- Cấu hình dịch vụ gửi email của Unified Go API (Resend pool hoặc SMTP).
