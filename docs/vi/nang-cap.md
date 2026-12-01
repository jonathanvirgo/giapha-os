# Nâng cấp

[← README](../../README.md)

## Tự động đồng bộ cơ sở dữ liệu (MySQL Auto-Migration)

Trên nhánh `mysql-go-api`, toàn bộ 11 bảng MySQL của Gia Phả OS được module `giapha` trong **Unified Go API** tự động khởi tạo và cập nhật mỗi khi dịch vụ Go API khởi động (`giapha.EnsureTables`). Bạn không cần chạy tay các file SQL migration PostgreSQL/Supabase cũ.

Admin có thể mở mục **Nâng cấp hệ thống** (`/dashboard/upgrade`) để kiểm tra phiên bản ứng dụng hiện tại và trạng thái sẵn sàng của cơ sở dữ liệu (`schemaReady`).

> **Khuyến nghị**: Luôn sao lưu dữ liệu trước khi nâng cấp lớn (tải file JSON tại **Dashboard → Sao lưu & phục hồi**, hoặc chạy `mysqldump` theo hướng dẫn ở [vps-mysql-go-api.md](vps-mysql-go-api.md#sao-lưu--khôi-phục-dữ-liệu)).

## Hướng dẫn cập nhật source code

### 1. Triển khai tự động qua GitHub Actions (VPS + PM2)

Nếu bạn dùng workflow [.github/workflows/deploy-vps3.yml](../../.github/workflows/deploy-vps3.yml):

- Chỉ cần push commit mới lên nhánh `mysql-go-api` (hoặc kích hoạt thủ công **Actions → workflow_dispatch**).
- Workflow sẽ tự build bản standalone ARM64, `rsync` bản release mới lên VPS, reload PM2, kiểm tra healthcheck `/login` và tự rollback nếu gặp lỗi.

### 2. Chạy bằng Docker Compose

```bash
git fetch origin
git pull --ff-only origin mysql-go-api
docker compose --env-file .env.local up -d --build
```

### 3. Chạy trực tiếp trên máy cá nhân / máy chủ riêng

```bash
git fetch origin
git pull --ff-only origin mysql-go-api
bun install
bun run build
```

Sau đó khởi động lại ứng dụng bằng lệnh đang dùng (ví dụ `bun run start` hoặc `pm2 reload giapha-os --update-env`).

### 4. Cập nhật Unified Go API

Nếu bản nâng cấp có thay đổi ở backend hoặc schema bảng MySQL, hãy cập nhật và khởi động lại dịch vụ Unified Go API trước, sau đó kiểm tra:

```bash
curl -s https://giapha.yourdomain.com/api/health
# Kỳ vọng: {"status":"ok","database":"ok","version":"2.8.0"}
```
