# Code Arena

Hệ thống nộp bài lập trình, chạy test tự động và AI chấm điểm (Nhóm 1.2). Thiết kế: [docs/design.md](docs/design.md).

## Cấu trúc

```
apps/api        Cloudflare Worker (Hono) — API, OAuth, (sau) Workflows, AI harness; phục vụ luôn web build
apps/web        React + Vite
packages/shared Zod schema dùng chung
```

## Chạy local

Yêu cầu: Node 22+, Docker (OrbStack).

```bash
npm install
npm run db:up            # Postgres local ở cổng 5433
npm run db:migrate
cp apps/api/.dev.vars.example apps/api/.dev.vars   # điền OAuth client id/secret
npm run dev:api          # Worker ở http://localhost:8787
npm run dev:web          # Web ở http://localhost:5180 (proxy /api → 8787)
```

Mở http://localhost:5180.

## Tạo OAuth app

Callback URL khi dev (đi qua Vite proxy):

| Provider | Nơi tạo | Callback URL |
|---|---|---|
| GitHub | Settings → Developer settings → OAuth Apps → New | `http://localhost:5180/api/auth/github/callback` |
| Google | Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web application) | `http://localhost:5180/api/auth/google/callback` |

Điền vào `apps/api/.dev.vars`. Đặt `BOOTSTRAP_TEACHER_EMAIL` là email của bạn để tài khoản đầu tiên là giảng viên.

## Biến môi trường (`apps/api/.dev.vars`)

| Biến | Ý nghĩa |
|---|---|
| `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET` | OAuth app |
| `BOOTSTRAP_TEACHER_EMAIL` | Email luôn có quyền giảng viên |
| `SETTINGS_ENC_KEY` | Khoá AES-256 mã hoá API key trong bảng `settings` — tạo bằng `openssl rand -base64 32`. **Đổi khoá = phải nhập lại các API key.** |
| `ONLINECOMPILER_API_KEY` | Tuỳ chọn — dùng khi Settings chưa có key sandbox |

Các cấu hình còn lại (LLM, Nhóm 1.1, sandbox, luật gắn cờ, email giảng viên) chỉnh trên trang **Cài đặt** của giảng viên.

## Đổi schema DB

Sửa `apps/api/src/db/schema.ts` → `npm run db:generate` → `npm run db:migrate`.
