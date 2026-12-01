# Triển khai, Vận hành & Bảo trì Gia Phả OS (MySQL & Unified Go API)

[← README](../../README.md)

Nhánh `mysql-go-api` thay thế toàn bộ Supabase (PostgreSQL, Auth, Storage, Resend trực tiếp) bằng module `giapha` tích hợp trong dịch vụ **Unified Go API**, kết nối trực tiếp MySQL và tái sử dụng sẵn hệ thống upload ảnh + gửi email của Go API.

---

## 1. Kiến trúc tổng quan

| Thành phần          | Công nghệ / Thư viện                       | Chức năng                                                        |
| :------------------ | :----------------------------------------- | :--------------------------------------------------------------- |
| **Frontend / BFF**  | Next.js 16 (App Router + Turbopack)        | Server Components, Server Actions, BFF API proxy & Client UI     |
| **Backend API**     | Unified Go API (`internal/modules/giapha`) | Xử lý nghiệp vụ, xác thực JWT, phân quyền & auto-migration MySQL |
| **Cơ sở dữ liệu**   | MySQL 8+ (ép múi giờ `UTC`)                | Tự động khởi tạo 11 bảng (`giapha.EnsureTables`) khi khởi động   |
| **Lưu trữ ảnh**     | `common.UploadImageBytes` (Go API)         | Lưu ảnh đại diện & thư viện ảnh (Cloudinary / ImgBB / Local...)  |
| **Gửi email**       | `common.SendSystemEmail` (Go API)          | Gửi email duyệt tài khoản & đặt lại mật khẩu (Resend / SMTP)     |
| **Giao diện & Cây** | Tailwind CSS v4, Lucide, Framer Motion, D3 | Chuẩn hóa theo [DESIGN.md](../../DESIGN.md), hỗ trợ 3 sơ đồ cây  |
| **Package Manager** | `bun` (dev/Docker) hoặc `pnpm` (CI/CD VPS) | Quản lý gói phụ thuộc và build                                   |

### Luồng xác thực & gọi API

- **Cookie phiên đăng nhập**: JWT được lưu trong cookie `HttpOnly` (`giapha_auth_token`) cùng origin Next.js — trình duyệt không bao giờ đọc được token thô.
- **Server Components & Server Actions**: gọi trực tiếp `${GIAPHA_API_URL}/api/v1/giapha/*` kèm header `Authorization: Bearer <token>`.
- **Client Components**: gọi proxy cùng origin `/api/giapha/*`, proxy tự gắn token từ cookie và chuyển tiếp sang Go API.

### Cấu trúc thư mục chính

```text
├── app/
│   ├── actions/          # Server Actions (member, data, settings, user, migrations, ...)
│   ├── api/              # BFF API Routes (auth/*, giapha/[...path], avatar, health, admin/approve)
│   ├── auth/             # Authentication pages/routes (callback, reset-password)
│   ├── dashboard/        # Các trang quản trị (members, stats, kinship, gallery, users, data, upgrade)
│   └── login/            # Trang đăng nhập / đăng ký
├── components/           # UI components tái sử dụng (FamilyTree, MindmapTree, BubbleMap, ...)
├── lib/api/              # HTTP client, config và proxy helpers gọi Unified Go API
├── utils/                # Helpers (âm lịch, GEDCOM, CSV, kiểm tra dữ liệu, kiểm thử)
├── scripts/              # Script di chuyển dữ liệu 1 lần từ Supabase sang MySQL
├── proxy.ts              # Next.js Proxy kiểm tra phiên đăng nhập & bảo vệ route
└── .github/workflows/    # CI test và workflow deploy tự động lên VPS
```

---

## 2. Tạo database MySQL

Kết nối vào máy chủ MySQL và tạo database `giapha`:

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

## 3. Cấu hình & triển khai Unified Go API

Trong file `.env` của dịch vụ Unified Go API, bổ sung:

```env
DB_GIAPHA="giapha"
GIAPHA_APP_URL="https://giapha.yourdomain.com"
GIAPHA_SITE_NAME="Gia Phả OS"
# Tuỳ chọn: danh sách email admin nhận thông báo duyệt tài khoản (ngăn cách bởi dấu phẩy)
ADMIN_NOTIFICATION_EMAIL=""
# Tuỳ chọn: IP/CIDR của VPS chạy Next.js (nếu không thuộc loopback/private) để rate-limit đọc đúng IP người dùng thật
GIAPHA_TRUSTED_PROXIES=""
```

Sau khi build và khởi động Go API, kiểm tra sức khỏe module:

```bash
curl -s https://api.yourdomain.com/api/v1/giapha/health
# Kỳ vọng: {"database":"ok","schemaReady":true,"status":"ok"}
```

---

## 4. Di chuyển dữ liệu & ảnh cũ từ Supabase sang MySQL (chỉ dùng 1 lần)

Script [scripts/migrate-from-supabase.mjs](../../scripts/migrate-from-supabase.mjs) sẽ:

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

Nếu muốn giữ nguyên mật khẩu bcrypt hiện tại của tất cả tài khoản (không cần bấm Quên mật khẩu), truyền thêm `SUPABASE_DB_URL` (dùng `psql` trên máy hoặc tự động fallback sang Docker `postgres` nếu máy chưa cài `psql`):

```bash
SUPABASE_ADMIN_EMAIL="admin@yourdomain.com" \
SUPABASE_ADMIN_PASSWORD="your-supabase-admin-password" \
SUPABASE_DB_URL="postgresql://postgres:...@db.xxx.supabase.co:5432/postgres" \
GO_API_URL="https://api.yourdomain.com" \
GO_API_KEY="your-unified-go-api-key" \
node scripts/migrate-from-supabase.mjs
```

> Tuỳ chọn `GO_UPLOAD_PROVIDER=cloudinary` (hoặc `imgbb`, `freeimage`, `telegram`, `local`...) nếu muốn ép nhà cung cấp lưu ảnh cụ thể.

### Import vào MySQL

```bash
mysql -h <MYSQL_HOST> -u <MYSQL_USER> -p giapha < scripts/migrated-giapha-mysql.sql
```

---

## 5. Triển khai `giapha-os` (Next.js)

Cấu hình biến môi trường trong `.env.local` hoặc `.env` (tham khảo đầy đủ ở [.env.example](../../.env.example); mọi biến đều được đọc lúc **runtime**, không cần rebuild khi thay đổi):

```env
# Mẹo: nếu Next.js và Go API ở cùng máy hoặc cùng mạng private VPC (ví dụ http://<PRIVATE_API_IP>:3080),
# nên trỏ thẳng IP nội bộ để giảm độ trễ xuống ~1-2ms thay vì đi vòng qua HTTPS công cộng.
GIAPHA_API_URL=http://127.0.0.1:3080
APP_URL=https://giapha.yourdomain.com
SITE_NAME=Gia Phả OS
SHORT_NAME=Gia Phả
# Chỉ đặt false nếu test tạm qua HTTP thuần chưa có SSL (mặc định true ở production):
# AUTH_COOKIE_SECURE=true
```

### Cách A: Chạy với Docker Compose

```bash
docker compose --env-file .env.local up -d --build
```

### Cách B: Triển khai tự động lên VPS bằng GitHub Actions (Standalone + PM2)

Workflow [.github/workflows/deploy-vps3.yml](../../.github/workflows/deploy-vps3.yml) tự động:

1. Build bản standalone (`BUILD_STANDALONE=1 pnpm build`) trên runner ARM64 và copy `public/`, `.next/static/`.
2. `rsync` bản build lên VPS theo mô hình atomic release (`/var/www/apps/nextjs/giapha-os/releases/<RELEASE_ID>`).
3. Symlink `.env` và `current`, reload tiến trình PM2 (`giapha-os`), kiểm tra healthcheck `http://127.0.0.1:3000/login` và tự động rollback nếu lỗi.
4. Giữ lại 3 bản release gần nhất.

Xem chi tiết cấu hình Cloudflare Tunnel + WAF + PM2 tại [cloudflare-waf-guide.md](cloudflare-waf-guide.md).

### Cách C: Chạy sau Reverse Proxy (Nginx) trên VPS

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

---

## 6. Bảo trì, kiểm tra mã nguồn & sao lưu

### Lệnh kiểm tra mã nguồn cục bộ

Chạy trước khi tạo commit hoặc deploy:

```bash
bun install
bun run lint          # ESLint (--max-warnings 0)
bun run format:check  # Kiểm tra định dạng Prettier (chạy `bun run format` để tự sửa)
bun run typecheck     # Kiểm tra kiểu TypeScript (tsc --noEmit)
bun run test          # Chạy toàn bộ unit tests
bun run build         # Kiểm tra production build
```

### Sao lưu & khôi phục dữ liệu

- **Qua giao diện Web (`/dashboard/data`)**: hỗ trợ xuất/nhập toàn bộ phả hệ định dạng `JSON`, `CSV` hoặc `GEDCOM` (tối đa 25 MB).
- **Sao lưu trực tiếp MySQL định kỳ**:

```bash
mysqldump -h <MYSQL_HOST> -u <MYSQL_USER> -p \
  --single-transaction --routines --triggers giapha \
  | gzip > "giapha_$(date +%Y%m%d_%H%M%S).sql.gz"
```

---

## 7. Khắc phục lỗi thường gặp (Troubleshooting)

### Lỗi 1: `/api/health` trả mã `503` hoặc trang báo mất kết nối cơ sở dữ liệu

- **Nguyên nhân**: Next.js không kết nối được tới `GIAPHA_API_URL` hoặc Go API chưa kết nối được MySQL.
- **Cách khắc phục**:
  1. Kiểm tra biến `GIAPHA_API_URL` trong `.env` / `.env.local` không có dấu `/` thừa sai định dạng và mở đúng firewall nội bộ giữa VPS Next.js và VPS Go API.
  2. Chạy `curl -s <GIAPHA_API_URL>/api/v1/giapha/health` trực tiếp từ máy chạy Next.js để xác minh phản hồi `{"database":"ok","schemaReady":true,"status":"ok"}`.

### Lỗi 2: Đăng nhập thành công nhưng lập tức bị đá về `/login`

- **Nguyên nhân**: Cookie `giapha_auth_token` có cờ `Secure` mặc định là `true` ở môi trường `production`, nhưng ứng dụng đang chạy qua HTTP thuần hoặc reverse proxy không gửi header `X-Forwarded-Proto: https`.
- **Cách khắc phục**:
  - Bật HTTPS và cấu hình đủ `X-Forwarded-Proto` + `X-Forwarded-Host` trên Nginx/Cloudflare Tunnel, đồng thời khai báo đúng `APP_URL=https://giapha.yourdomain.com`.
  - Chỉ đặt `AUTH_COOKIE_SECURE=false` khi kiểm thử tạm trên HTTP nội bộ không có SSL.

### Lỗi 3: Lỗi `413 Request Entity Too Large` khi tải ảnh hoặc khôi phục sao lưu

- **Nguyên nhân**: Giới hạn kích thước request body của reverse proxy (mặc định Nginx là `1m`).
- **Cách khắc phục**: Tăng `client_max_body_size 30m;` trong cấu hình Nginx và reload Nginx.

### Lỗi 4: Không gửi được email duyệt tài khoản hoặc quên mật khẩu

- **Nguyên nhân**: Chưa cấu hình `GIAPHA_APP_URL`, `ADMIN_NOTIFICATION_EMAIL` hoặc provider gửi email (Resend / SMTP) trong `.env` của Unified Go API.
- **Cách khắc phục**: Kiểm tra log dịch vụ Unified Go API và xác minh cấu hình `common.SendSystemEmail`.
