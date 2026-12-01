# Đóng góp cho Gia Phả OS

Cảm ơn bạn đã đóng góp: báo lỗi, đề xuất và pull request đều được hoan nghênh.

Nếu phát hiện lỗi bảo mật, **không** mở issue công khai — vui lòng báo riêng theo [SECURITY.md](SECURITY.md).

## Trước khi bắt đầu

- Kiểm tra các issues hiện có trước khi tạo mới. Với thay đổi lớn, nên mở issue trao đổi trước khi viết code.
- Tuyệt đối không dán dữ liệu gia phả thật, khóa bí mật (key/token) hay nội dung `.env` vào issue hoặc PR; hãy dùng dữ liệu giả.

## Cài đặt môi trường phát triển

Cần [Bun](https://bun.sh/) (hoặc `pnpm`) và một instance Unified Go API đang chạy (xem [docs/vi/cai-dat.md](docs/vi/cai-dat.md)):

```bash
bun install
cp .env.example .env.local   # điền GIAPHA_API_URL và APP_URL
bun run dev
```

## Kiểm tra trước khi gửi PR

CI ([.github/workflows/test.yml](.github/workflows/test.yml), chạy theo release tag `v*` và `workflow_dispatch`) thực thi các lệnh sau. Hãy chạy toàn bộ ở máy cục bộ trước khi mở PR:

```bash
bun run lint          # eslint (--max-warnings 0)
bun run format:check  # prettier (`bun run format` để tự định dạng)
bun run typecheck     # tsc --noEmit
bun run test          # bun test
```

- CI cũng kiểm thử build Docker image (`bun run build` với `BUILD_STANDALONE=1`); hãy tự chạy `bun run build` nếu bạn sửa `next.config.ts` hoặc `Dockerfile`.
- Đặt file test ngay cạnh file nguồn (`utils/csv.ts` → `utils/csv.test.ts`).
- Code gọi Unified Go API được kiểm thử bằng `utils/testing/fakeApiClient.ts` và `utils/testing/mockApiServer.ts` (xem `utils/adminActions.test.ts`, `utils/memberActions.test.ts`).
- Các trang thống kê (như `/dashboard/stats`) chỉ nên lấy các trường cần thiết trên server (xem `STATS_PERSON_COLUMNS` trong `utils/familyStats.ts`), tránh tải thừa dữ liệu.
- Thay đổi cấu trúc cơ sở dữ liệu MySQL được quản lý trong module `giapha` (`giapha.EnsureTables`) của Unified Go API.
- Thay đổi giao diện phải tuân thủ nghiêm ngặt [DESIGN.md](DESIGN.md): chỉ sử dụng các token đã định nghĩa, không tự tạo token mới.

## Ngôn ngữ giao diện (i18n)

Ứng dụng hỗ trợ song ngữ giao diện tiếng Việt và tiếng Anh. Mọi chuỗi hiển thị cho người dùng phải đặt trong `lib/i18n/messages.ts` cho cả `vi` và `en` (`lib/i18n/messages.test.ts` tự kiểm tra khớp key), không hard-code chuỗi trong component.

- Client component đọc chuỗi qua `useI18n()`; chỉ dùng `import type` từ `lib/i18n/messages.ts` trong client code (các giá trị dùng chung như `locales` lấy từ `lib/i18n/locales.ts`).
- Placeholder dạng `{name}` được thay bằng `interpolate()` trong `lib/i18n/interpolate.ts`. Với số nhiều, truyền `{ count }` và khai báo thêm key `<key>_one` cho cả `en` và `vi`.
- `app/global-error.tsx` dùng `lib/i18n/globalErrorMessages.ts` (được gộp sẵn vào `messages.ts`).

## Commit và Pull Request

- Dùng chuẩn [Conventional Commits](https://www.conventionalcommits.org): `<type>(<scope>): <summary>`, ví dụ `fix(kinship): handle a missing parent` (`feat`, `fix`, `docs`, `test`, `refactor`, `chore`).
- Giữ mỗi PR tập trung vào một thay đổi rõ ràng và điền đầy đủ pull request template.
- Ghi tóm tắt thay đổi người dùng thấy được vào mục `## [Unreleased]` trong [CHANGELOG.md](CHANGELOG.md).
