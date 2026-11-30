# Triển khai GiaPha-OS trên VPS với MySQL & Unified Go API

Nhánh `mysql-go-api` thay thế toàn bộ Supabase (PostgreSQL, Auth, Storage, Resend trực tiếp) bằng module `giapha` tích hợp trong dịch vụ Go (`unified-project/services/go`), kết nối trực tiếp MySQL và tái sử dụng sẵn hệ thống upload ảnh + gửi email của Unified Go API.

## Kiến trúc tổng quan

- **Frontend / BFF (`giapha-os` — Next.js 16)**:
  - Lưu JWT phiên đăng nhập trong cookie `HttpOnly` (`giapha_auth_token`) cùng origin Next.js (trình duyệt không bao giờ đọc token thô).
  - Server Components & Server Actions gọi trực tiếp `${GIAPHA_API_URL}/api/v1/giapha/*` kèm `Authorization: Bearer <token>`.
  - Client Components gọi proxy cùng origin `/api/giapha/*`, proxy tự gắn token từ cookie và chuyển tiếp sang Go API.
- **Backend (`unified-project/services/go/internal/modules/giapha`)**:
  - Kết nối MySQL qua pool `DB_GIAPHA="giapha"` (ép múi giờ `UTC` để giữ optimistic locking `updated_at` chính xác).
  - Tự động khởi tạo 11 bảng MySQL (`giapha.EnsureTables`) khi server khởi động.
  - Upload ảnh đại diện & thư viện ảnh qua `common.UploadImageBytes` (Cloudinary / ImgBB / Freeimage / ImageKit / Postimages / Telegram / Local).
  - Gửi email duyệt tài khoản & đặt lại mật khẩu qua `common.SendSystemEmail` (Resend pool / SMTP).

---

## Bước 1: Tạo database MySQL trên VPS DB

SSH vào máy chủ MySQL (VPS 3) và tạo database `giapha`:

```sql
CREATE DATABASE IF NOT EXISTS giapha
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
```

Đảm bảo user MySQL cấu hình trong `DB_DEFAULT_USER` có đủ quyền trên database `giapha`:

```sql
GRANT ALL PRIVILEGES ON giapha.* TO 'your_db_user'@'%';
FLUSH PRIVILEGES;
```

---

## Bước 2: Cấu hình & triển khai Unified Go API

Trong file `.env` của `unified-project/services/go`, bổ sung:

```env
DB_GIAPHA="giapha"
GIAPHA_APP_URL="https://giapha.yourdomain.com"
GIAPHA_SITE_NAME="Gia Phả OS"
# Tuỳ chọn: danh sách email admin nhận thông báo duyệt tài khoản (ngăn cách bởi dấu phẩy)
ADMIN_NOTIFICATION_EMAIL=""
# Tuỳ chọn: IP/CIDR của VPS chạy Next.js (nếu không thuộc loopback/private 10.x) để rate-limit đọc đúng IP người dùng thật
GIAPHA_TRUSTED_PROXIES=""
```

Sau đó build và deploy Go API như bình thường (`./deploy.sh` trong `unified-project/services/go`).
Kiểm tra sức khỏe module:

```bash
curl -s https://api.dinhduongtot.net/api/v1/giapha/health
# Kỳ vọng: {"database":"ok","schemaReady":true,"status":"ok"}
```

---

## Bước 3: Di chuyển dữ liệu & ảnh cũ từ Supabase sang MySQL

Script [`scripts/migrate-from-supabase.mjs`](../../scripts/migrate-from-supabase.mjs) sẽ:

1. Tải toàn bộ bảng từ Supabase (`users`, `persons`, `person_details_private`, `relationships`, `custom_events`, `family_settings`, `gallery_items`, `gallery_item_persons`).
2. Tải ảnh từ 2 bucket `avatars` & `gallery` trên Supabase Storage rồi upload lại lên Go API `/api/upload/image` (có cache tại `scripts/.migration-media-cache.json` để chạy lại không bị upload trùng).
3. Sinh file SQL MySQL idempotent tại `scripts/migrated-giapha-mysql.sql`.

### Chạy thử (`--dry-run`)

```bash
SUPABASE_ADMIN_EMAIL="admin@yourdomain.com" \
SUPABASE_ADMIN_PASSWORD="your-supabase-admin-password" \
node scripts/migrate-from-supabase.mjs --dry-run
```

> Script tự đọc `NEXT_PUBLIC_SUPABASE_URL` và `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY` từ `.env` nếu có. Bạn cũng có thể dùng `SUPABASE_SERVICE_ROLE_KEY` thay cho email/password.

### Chạy di chuyển thực tế

Nếu muốn giữ nguyên mật khẩu bcrypt hiện tại của tất cả tài khoản (không cần bấm Quên mật khẩu), truyền thêm `SUPABASE_DB_URL` (cần cài `psql` trên máy chạy script):

```bash
SUPABASE_ADMIN_EMAIL="admin@yourdomain.com" \
SUPABASE_ADMIN_PASSWORD="your-supabase-admin-password" \
SUPABASE_DB_URL="postgresql://postgres:...@db.xxx.supabase.co:5432/postgres" \
GO_API_URL="https://api.dinhduongtot.net" \
GO_API_KEY="your-unified-go-api-key" \
node scripts/migrate-from-supabase.mjs
```

> Tuỳ chọn `GO_UPLOAD_PROVIDER=cloudinary` (hoặc `imgbb`, `freeimage`, `telegram`, `local`...) nếu muốn ép nhà cung cấp lưu ảnh cụ thể.

### Import vào MySQL

```bash
mysql -h <MYSQL_HOST> -u <MYSQL_USER> -p giapha < scripts/migrated-giapha-mysql.sql
```

---

## Bước 4: Triển khai `giapha-os` (Next.js)

Cấu hình biến môi trường (`.env.local` hoặc `docker-compose.yml`, tham khảo chi tiết ở `.env.example`):

```env
# Mẹo: nếu Next.js và Go API ở cùng mạng private VPC (ví dụ http://10.0.0.121:3080),
# nên trỏ thẳng IP nội bộ để giảm độ trễ xuống ~1-2ms.
GIAPHA_API_URL=https://api.dinhduongtot.net
APP_URL=https://giapha.yourdomain.com
SITE_NAME=Gia Phả OS
SHORT_NAME=Gia Phả
# Chỉ đặt false nếu test tạm qua HTTP chưa có SSL (mặc định true ở production):
# AUTH_COOKIE_SECURE=true
```

Build và chạy với Docker hoặc trực tiếp bằng Bun/Node:

```bash
# Chạy Docker Compose
docker compose --env-file .env.local up -d --build

# Hoặc build standalone trực tiếp
BUILD_STANDALONE=1 npm run build
node .next/standalone/server.js
```

### Mẫu cấu hình Reverse Proxy (Nginx) trên VPS

> **Quan trọng**: Nginx mặc định chỉ cho `client_max_body_size 1m` — bắt buộc nâng lên `30m` để upload ảnh gallery (tối đa 10 MB) và khôi phục bản sao lưu JSON (tối đa 25 MB) không bị lỗi `413`.

```nginx
server {
    listen 443 ssl http2;
    server_name giapha.yourdomain.com;

    # Cho phép upload ảnh & restore backup tới 25MB
    client_max_body_size 30m;

    # Nén JSON/HTML cho gia phả lớn
    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
```

Kiểm tra healthcheck Next.js:

```bash
curl -s https://giapha.yourdomain.com/api/health
# Kỳ vọng: {"status":"ok","database":"ok","version":"2.8.0"}
```
