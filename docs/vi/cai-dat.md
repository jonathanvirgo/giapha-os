# Cài đặt

[← README](../../README.md)

Gia Phả OS (nhánh `mysql-go-api`) chạy kiến trúc **Next.js 16 (Frontend/BFF)** kết nối tới **Unified Go API + MySQL**. Toàn bộ cấu hình backend được đọc lúc **runtime** — không cần rebuild khi thay đổi biến môi trường.

---

## Yêu cầu chuẩn bị

1. **MySQL 8+** đã tạo database `giapha` (`utf8mb4_unicode_ci`).
2. **Unified Go API** (module `giapha`) đang chạy và kiểm tra được endpoint sức khỏe:
   ```bash
   curl -s http://127.0.0.1:3080/api/v1/giapha/health
   # Kỳ vọng: {"database":"ok","schemaReady":true,"status":"ok"}
   ```
   _(Xem chi tiết cài đặt MySQL & Go API tại [vps-mysql-go-api.md](vps-mysql-go-api.md).)_

---

## Cách 1: Chạy trên máy cá nhân (Development)

Yêu cầu: máy đã cài [Node.js](https://nodejs.org/en) (>= 20.9) và [Bun](https://bun.sh/) (hoặc `pnpm`).

1. Clone project về máy và tạo file `.env.local` từ `.env.example`:

```bash
cp .env.example .env.local
```

2. Mở `.env.local` và điền thông số kết nối Go API:

```env
GIAPHA_API_URL=http://127.0.0.1:3080
APP_URL=http://localhost:3000
SITE_NAME=Gia Phả OS
SHORT_NAME=Gia Phả
```

3. Cài thư viện và chạy dự án:

```bash
bun install
bun run dev
```

Mở trình duyệt tại `http://localhost:3000`. Người đăng ký đầu tiên tự động có quyền **admin** và đăng nhập được ngay.

---

## Cách 2: Chạy bằng Docker (Self-host)

Phù hợp khi tự host trên VPS hoặc máy chủ riêng. Yêu cầu: [Docker](https://docs.docker.com/get-docker/) có Docker Compose.

1. Clone project, copy `.env.example` thành `.env.local` và điền đầy đủ biến môi trường (không bọc dấu nháy quanh giá trị nếu chạy bằng `docker run --env-file`):

```env
GIAPHA_API_URL=http://<PRIVATE_API_IP>:3080
APP_URL=https://giapha.yourdomain.com
SITE_NAME=Gia Phả OS
SHORT_NAME=Gia Phả
# Mặc định true ở production (yêu cầu HTTPS qua Nginx/Caddy/Cloudflare).
# Chỉ đặt false nếu test tạm qua HTTP thuần:
# AUTH_COOKIE_SECURE=true
```

2. Build và khởi chạy:

```bash
docker compose --env-file .env.local up -d --build
```

Hoặc dùng trực tiếp `docker build` / `docker run` (không cần `--build-arg`):

```bash
docker build -t giapha-os .
docker run -d -p 3000:3000 --env-file .env.local --restart always giapha-os
```

- Image có sẵn `HEALTHCHECK` gọi `/login` mỗi 30 giây (`docker ps` hiển thị `healthy` / `unhealthy`).
- Khi chạy sau Nginx, nhớ cấu hình `client_max_body_size 30m` và đủ header `X-Forwarded-Proto` / `X-Forwarded-Host` (xem mẫu Nginx ở [vps-mysql-go-api.md](vps-mysql-go-api.md#cách-c-chạy-sau-reverse-proxy-nginx-trên-vps)).

---

## Cách 3: Triển khai trên VPS bằng PM2 + Cloudflare Tunnel (CI/CD)

Nếu muốn triển khai trực tiếp trên VPS không dùng Docker, giữ nguyên `Bot Fight Mode = On` của Cloudflare và tự động deploy qua GitHub Actions, xem hướng dẫn chi tiết tại:

- [Triển khai & Vận hành trên VPS với MySQL & Go API](vps-mysql-go-api.md)
- [Cấu hình Cloudflare WAF & PM2 + Cloudflare Tunnel](cloudflare-waf-guide.md)

---

## Biến môi trường hỗ trợ

Xem mô tả chi tiết trong [.env.example](../../.env.example):

| Biến                 | Bắt buộc | Mô tả                                                                               |
| :------------------- | :------: | :---------------------------------------------------------------------------------- |
| `GIAPHA_API_URL`     |    Có    | URL gốc của Unified Go API (server-side; ưu tiên IP nội bộ để giảm độ trễ).         |
| `APP_URL`            |    Có    | URL công khai của ứng dụng (dùng cho CSRF origin check, redirect, sitemap, OG).     |
| `SITE_NAME`          |  Không   | Tên hiển thị ở tiêu đề và trang giới thiệu (mặc định `Gia Phả OS`).                 |
| `SHORT_NAME`         |  Không   | Tên ngắn dưới biểu tượng PWA trên điện thoại (mặc định `Gia Phả`).                  |
| `AUTH_COOKIE_SECURE` |  Không   | Cờ `Secure` cho cookie phiên đăng nhập (mặc định `true` khi `NODE_ENV=production`). |

Ảnh chia sẻ mạng xã hội (Open Graph) là `public/og-image.png` (1200×630), bạn có thể thay bằng ảnh của dòng họ.

---

## Kiểm tra sức khỏe hệ thống (`/api/health`)

Endpoint `/api/health` kiểm tra kết nối từ Next.js sang Unified Go API và MySQL:

```bash
curl -s https://giapha.yourdomain.com/api/health
# Kỳ vọng (HTTP 200): {"status":"ok","database":"ok","version":"2.8.0"}
```

Trả về HTTP `503` nếu không kết nối được Go API hoặc MySQL; không lộ dữ liệu gia phả. Có thể dùng endpoint này cho công cụ giám sát uptime (UptimeRobot, Cloudflare Health Checks...).
