<p align="center">
  <img src="public/icon.png" alt="Gia Phả OS Icon" width="100" height="100" style="border-radius: 22%; border: 0.5px solid rgba(0,0,0,0.1);" />
</p>

# Gia Phả OS (Gia Phả Open Source)

Đây là mã nguồn mở cho ứng dụng quản lý gia phả dòng họ, cung cấp giao diện trực quan để xem sơ đồ phả hệ, quản lý thành viên và tìm kiếm danh xưng.

Phiên bản trên nhánh `mysql-go-api` sử dụng **Next.js 16 (Frontend/BFF)** kết nối **Unified Go API + MySQL**, phù hợp để tự triển khai (self-host) hoàn toàn trên VPS bằng Docker hoặc PM2 + Cloudflare Tunnel, giúp gia đình nắm trọn quyền kiểm soát dữ liệu.

Phù hợp với người Việt Nam.

## Tài liệu

| Tài liệu                                                       | Nội dung                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [Cài đặt](docs/vi/cai-dat.md)                                  | Chạy máy cá nhân, Docker Compose, biến môi trường, kiểm tra `/api/health`             |
| [Vercel + TiDB Cloud](docs/vi/vercel-tidb-cloud.md)            | Kết nối trực tiếp từ Vercel tới TiDB Cloud Serverless / MySQL trên nhánh `tidb-cloud` |
| [Triển khai & Bảo trì VPS](docs/vi/vps-mysql-go-api.md)        | Kiến trúc MySQL + Go API, migrate từ Supabase, Nginx, sao lưu, troubleshooting        |
| [Cloudflare WAF & PM2 Tunnel](docs/vi/cloudflare-waf-guide.md) | Bộ rule Cloudflare WAF (Free), PM2 + Cloudflare Tunnel & CI/CD GitHub Actions         |
| [Tài khoản và đăng nhập](docs/vi/tai-khoan.md)                 | Tài khoản đầu tiên, phân quyền, duyệt tài khoản mới, cấu hình gửi email               |
| [Nâng cấp](docs/vi/nang-cap.md)                                | Tự động đồng bộ schema MySQL (`EnsureTables`), cập nhật source code                   |
| [Tính năng chi tiết](docs/vi/tinh-nang.md)                     | Âm lịch và ngày giỗ, file .ics, kiểm tra dữ liệu, sao lưu, thư viện ảnh               |
| [GEDCOM](docs/vi/gedcom.md)                                    | Xuất/nhập GEDCOM với Gramps, MyHeritage và các chương trình khác                      |

## Các tính năng chính

- **Sơ đồ trực quan**: xem gia phả dạng Cây, Sơ đồ tư duy (Mindmap) và Bong bóng; kéo, phóng to/thu nhỏ bằng chuột, cảm ứng hoặc bàn phím.
- **Xuất ảnh và PDF**: xuất cây ra ảnh, PDF một trang hoặc PDF nhiều trang A4/A3 để in và dán ghép.
- **Tìm danh xưng**: tự động xác định cách xưng hô (Bác, Chú, Cô, Dì...) giữa hai thành viên.
- **Quản lý thành viên và quan hệ**: thông tin, ảnh đại diện, nơi an táng, thứ tự nhánh; hỗ trợ đa thê, đa phu, con nuôi. Bấm ⌘/Ctrl + K để tìm nhanh một thành viên.
- **Kiểm tra dữ liệu**: cảnh báo quan hệ vô lý, ngày tháng sai và người có thể trùng; gộp hai hồ sơ trùng.
- **Thống kê và sự kiện**: sinh nhật, ngày giỗ theo âm lịch Việt Nam, sự kiện tuỳ chỉnh, thống kê dòng họ; thêm tất cả vào Google/Apple Calendar bằng file .ics.
- **In hồ sơ và Phả ký**: in hồ sơ một thành viên, hoặc in cả gia phả thành sách theo từng đời.
- **Phòng trưng bày ảnh**: lưu ảnh gia đình, gắn thẻ thành viên có trong ảnh.
- **Sao lưu và phục hồi**: xuất/nhập JSON, CSV, GEDCOM; thay toàn bộ cây hoặc thêm một nhánh vào cây hiện có (tối đa 25 MB).
- **Bảo mật**: phân quyền Admin, Editor, Member; JWT phiên đăng nhập lưu trong cookie `HttpOnly` cùng origin, bảo vệ dữ liệu qua Unified Go API + MySQL.
- **Đa thiết bị, hai ngôn ngữ**: dùng tốt trên máy tính và điện thoại, chuyển giữa tiếng Việt và tiếng Anh, thêm được vào màn hình chính (PWA).

Mô tả đầy đủ từng tính năng: [docs/vi/tinh-nang.md](docs/vi/tinh-nang.md).

## Hình ảnh giao diện

![Sơ đồ cây](docs/screenshots/tree.png)

![Tìm danh xưng](docs/screenshots/kinship.png)

Xem thêm ảnh khác: [docs/screenshots/](docs/screenshots/)

## Cài đặt nhanh

1. Khởi chạy **Unified Go API** đã kết nối database MySQL `giapha` (xem [docs/vi/vps-mysql-go-api.md](docs/vi/vps-mysql-go-api.md)).
2. Sao chép `.env.example` thành `.env.local` và điền `GIAPHA_API_URL`, `APP_URL`, `SITE_NAME`:
   ```bash
   cp .env.example .env.local
   ```
3. Chạy trên máy cá nhân hoặc bằng Docker Compose:
   ```bash
   # Máy cá nhân
   bun install && bun run dev

   # Hoặc Docker Compose
   docker compose --env-file .env.local up -d --build
   ```
4. Mở ứng dụng và đăng ký tài khoản đầu tiên — tài khoản này tự động có quyền **admin**.

Xem hướng dẫn chi tiết (máy cá nhân, Docker, VPS + PM2 + Cloudflare Tunnel): [docs/vi/cai-dat.md](docs/vi/cai-dat.md).

### Cập nhật source code

- **GitHub Actions (VPS + PM2)**: push lên nhánh `mysql-go-api` để tự động build standalone và triển khai atomic release (có auto-rollback).
- **Docker Compose**: `git pull --ff-only origin mysql-go-api && docker compose --env-file .env.local up -d --build`.
- **Máy cá nhân / tự host**: `git pull --ff-only origin mysql-go-api`, `bun install`, `bun run build`, rồi khởi động lại ứng dụng.

Chi tiết: [docs/vi/nang-cap.md](docs/vi/nang-cap.md).

## Phân quyền người dùng

1. **Admin (Quản trị viên):** có toàn quyền đối với hệ thống.
2. **Editor (Biên soạn):** thêm, sửa, xoá hồ sơ thành viên và các mối quan hệ.
3. **Member (Thành viên):** xem sơ đồ gia phả và thống kê; thêm, sửa, xoá sự kiện do chính mình tạo.

Tài khoản đăng ký sau người đầu tiên là **Member** và phải chờ admin duyệt. Xem [docs/vi/tai-khoan.md](docs/vi/tai-khoan.md).

## Đóng góp

Dự án hoan nghênh mọi báo lỗi (issues) và pull request. Xem hướng dẫn ở [CONTRIBUTING.md](CONTRIBUTING.md). Phát hiện lỗi bảo mật? Báo riêng theo [SECURITY.md](SECURITY.md), không mở issue công khai.

## Tuyên bố từ chối trách nhiệm và quyền riêng tư

> **Dự án này chỉ cung cấp mã nguồn. Tác giả không thu thập hay lưu trữ bất kỳ dữ liệu cá nhân nào.**

- **Tự lưu trữ hoàn toàn:** toàn bộ dữ liệu gia phả (tên, ngày sinh, quan hệ, thông tin liên hệ...) nằm **trong máy chủ MySQL và hệ thống lưu trữ của chính bạn**. Tác giả dự án không có quyền truy cập vào dữ liệu đó.
- **Không thu thập dữ liệu:** mã nguồn không có analytics, tracking hay telemetry.
- **Bạn kiểm soát dữ liệu của bạn:** bạn có thể xoá, xuất hoặc di chuyển dữ liệu bất cứ lúc nào.

## Giấy phép

Dự án được phân phối dưới [giấy phép MIT](LICENSE). Copyright (c) 2026 HomieLab.
