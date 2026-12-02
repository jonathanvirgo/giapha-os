# Hướng dẫn triển khai nhánh `tidb-cloud` trên Vercel kết nối thẳng TiDB Cloud

Nhánh **`tidb-cloud`** tích hợp trực tiếp tầng truy vấn SQL (`mysql2/promise` + `bcryptjs` + JWT HS256) ngay trong Next.js Server/Route Handlers để **kết nối thẳng từ Vercel tới TiDB Cloud Serverless (hoặc MySQL 8)** mà **không cần đi qua Go API / Cloudflare**.

## 1. Tương thích 100% với dữ liệu đồng bộ từ VPS

- Sử dụng **cùng 11 bảng SQL và cấu trúc cột** như module `giapha` trong `unified-project` (`users`, `user_approval_requests`, `password_reset_tokens`, `auth_attempts`, `persons`, `person_details_private`, `relationships`, `custom_events`, `family_settings`, `gallery_items`, `gallery_item_persons`).
- Dữ liệu `giapha` được `TIDB_SYNC` đồng bộ hằng ngày từ VPS 3 lên TiDB Cloud (`TIDB_CLUSTER_3_DBS="giapha,edunext"`) **dùng được ngay lập tức** — giữ nguyên mật khẩu `bcrypt` của mọi tài khoản.
- Không dùng `GET_LOCK` (vốn không hỗ trợ trên TiDB Serverless), thay bằng giao dịch ACID `FOR UPDATE` tương thích hoàn toàn với TiDB Cloud.

---

## 2. Cấu hình trên Vercel

1. Trong **Vercel Project → Settings → Git**, đổi **Production Branch** sang **`tidb-cloud`**.
2. Vào **Settings → Environment Variables**, khai báo các biến sau:

### Biến bắt buộc

| Biến           | Giá trị mẫu                                                                                    | Ghi chú                                                                                                                                                                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL` | `mysql://<prefix>.root:<password>@gateway01.ap-southeast-1.prod.aws.tidbcloud.com:4000/giapha` | Lấy từ _TiDB Cloud → Connect → Node.js_. Tự động bật TLS 1.2+ cho `*.tidbcloud.com` và tự giải mã ký tự đặc biệt nếu mật khẩu đã URL-encode. _(Hoặc khai báo rời `TIDB_HOST`, `TIDB_PORT`, `TIDB_USER`, `TIDB_PASSWORD`, `TIDB_DATABASE`.)_ |
| `JWT_SECRET`   | Chuỗi bí mật >= 32 ký tự                                                                       | Nếu đặt trùng `JWT_SECRET` với `unified-project` trên VPS thì token tương thích cả 2 bên.                                                                                                                                                   |
| `APP_URL`      | `https://nguyenviet.vercel.app`                                                                | Dùng cho kiểm tra CSRF origin và tạo link trong email.                                                                                                                                                                                      |

### Biến tùy chọn (Email & Upload ảnh khi chạy độc lập trên Vercel)

| Nhóm               | Biến môi trường                                                                                                                                                                                                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Schema**         | `DB_AUTO_MIGRATE=true` _(mặc định `true` — tự tạo bảng nếu DB trống; đặt `false` nếu dùng user SQL chỉ có quyền đọc/ghi dữ liệu)_                                                                                                                                                                 |
| **Email (Resend)** | `RESEND_API_KEY`, `FROM_EMAIL`, `ADMIN_NOTIFICATION_EMAIL`                                                                                                                                                                                                                                        |
| **Upload ảnh**     | Chọn 1 trong các dịch vụ (giống hệt biến bên Go API): `CLOUDINARY_URL`, hoặc `IMGBB_API_KEY`, hoặc `FREEIMAGE_API_KEY`, hoặc `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` _(nếu bật `TELEGRAM_BOT_TOKEN`, route `/api/avatar` trên Vercel cũng tự stream được toàn bộ ảnh Telegram đồng bộ từ VPS)_. |

---

## 3. Kiểm tra sau khi Deploy trên Vercel

1. Mở `https://nguyenviet.vercel.app/api/health` → kỳ vọng trả về HTTP `200`:
   ```json
   { "status": "ok", "database": "ok", "version": "2.8.0" }
   ```
2. Đăng nhập tại `https://nguyenviet.vercel.app/login` bằng tài khoản quản trị viên đã có trong TiDB Cloud (hoặc đăng ký tài khoản đầu tiên nếu database trống — tài khoản đầu tiên tự động nhận quyền `admin`).
3. Cron sẵn có trong `vercel.json` (`/api/health` mỗi ngày) sẽ tự động giữ cụm TiDB Cloud Serverless hoạt động ổn định.
