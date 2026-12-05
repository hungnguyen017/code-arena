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

## Đăng nhập Google (OAuth)

1. [Google Cloud Console](https://console.cloud.google.com/) → tạo/chọn project.
2. **APIs & Services → OAuth consent screen**: User type **External**, điền tên app + email; ở *Test users* thêm các email được đăng nhập khi app còn ở chế độ Testing.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → *Web application*:
   - Authorized JavaScript origins: `http://localhost:5180`
   - Authorized redirect URIs: `http://localhost:5180/api/auth/google/callback`
   - Khi deploy thêm domain thật, ví dụ `https://code-arena.<you>.workers.dev` và `https://code-arena.<you>.workers.dev/api/auth/google/callback`.
4. Copy Client ID / Client secret vào `apps/api/.dev.vars` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), đặt `BOOTSTRAP_TEACHER_EMAIL` là email của bạn để tài khoản đầu tiên là giảng viên, rồi khởi động lại `npm run dev:api`.
5. Production: `npx wrangler secret put GOOGLE_CLIENT_ID` (và `GOOGLE_CLIENT_SECRET`), `APP_URL` trong `wrangler.jsonc` = domain thật.

## Biến môi trường (`apps/api/.dev.vars`)

| Biến | Ý nghĩa |
|---|---|
| `GOOGLE_CLIENT_ID/SECRET` | OAuth client Google |
| `BOOTSTRAP_TEACHER_EMAIL` | Email luôn có quyền giảng viên |
| `SETTINGS_ENC_KEY` | Khoá AES-256 mã hoá API key trong bảng `settings` — tạo bằng `openssl rand -base64 32`. **Đổi khoá = phải nhập lại các API key.** |
| `ONLINECOMPILER_API_KEY` | Tuỳ chọn — dùng khi Settings chưa có key sandbox |

Các cấu hình còn lại (LLM, Nhóm 1.1, sandbox, luật gắn cờ, email giảng viên) chỉnh trên trang **Cài đặt** của giảng viên.

## Bài tập & chạy test (kiểu "viết hàm")

Sinh viên **chỉ viết hàm** theo chữ ký giảng viên khai báo (vd `solve(a: long, b: long) -> long`); hệ thống ghép một driver
gọi hàm với từng test và so sánh giá trị trả về — không viết `main`, không đọc input / in kết quả (print/cout để debug được
chuyển sang stderr). Test case: input = mảng JSON đối số (`[1, 2]`, `[[2,7,11,15], 9]`), output = giá trị JSON trả về
(`3`, `[0,1]`, `"abc"`, `true`); double so ở 6 chữ số thập phân. Chi tiết: [docs/design.md §3.1a](docs/design.md).

- **Ngôn ngữ**: mỗi bài tập cho phép một tập ngôn ngữ (`languages`, vd C++ và Python); SV chọn ngôn ngữ trong editor, code khung
  sinh tự động từ chữ ký (`templateFor(signature, language)`), mỗi bài nộp lưu ngôn ngữ riêng.
- **Đề bài** chỉ mô tả bài toán + ràng buộc, không chứa code / chữ ký; ví dụ hiển thị từ test mẫu kiểu LeetCode
  (`Input: a = 1, b = 2`, `Output: 3`).

- Sandbox: onlinecompiler.io (`apps/api/src/sandbox`), driver ở `apps/api/src/sandbox/driver.ts`.
- Kiểm thử driver local (cần `python3` và `clang++`/`g++`):
  ```bash
  npx esbuild apps/api/scripts/driver-check.ts --bundle --platform=node --format=esm --outfile=/tmp/driver-check.mjs --log-level=warning && node /tmp/driver-check.mjs
  ```
- Bài cũ kiểu stdin/stdout (`signature = null`) không còn chấm được. Chuyển bài demo `DEMO01`: `apps/api/scripts/migrate-demo01.ts`.

## Chấm điểm AI

Giảng viên bấm **Chấm bài** (hoặc cron tự chạy khi hết hạn nộp) → workflow `grade-assignment`:
gửi bài mới nhất của mỗi SV sang Nhóm 1.1 quét tương đồng (mỗi ngôn ngữ một scan — bài C++ chỉ so với bài C++)
→ AI chấm từng bài theo rubric → bảng điểm.
Bài bị gắn cờ nghi chép hoặc self-check thất bại sẽ **chờ GV duyệt** trước khi SV thấy điểm.

- **Nhóm 1.1**: Settings → *Kết nối Nhóm 1.1* → bật *Dùng Mock 1.1* để dùng bản giả lập có sẵn
  (`/api/mock/1.1/api/v1/similarity/scans`). Ví dụ request/response: `docs/nhom-1.1-mock-response.json`.
- **LLM**: Settings → *AI chấm điểm* → nhập API key OpenAI + model. Chưa có key thì dùng LLM giả:
  ```bash
  node apps/api/scripts/llm-stub.mjs   # http://localhost:8899/v1, key "stub", model "stub-grader"
  ```
- **AI Harness** (`apps/api/src/ai`): prompt `v1`/`v2`/`v3` ↔ phương án A/B/C, 3 tool
  (`xem_ket_qua_chay_test`, `xem_thong_so_code`, `lay_bao_cao_tu_nhom_1_1`), structured output,
  self-check (cộng điểm, vượt max, lộ lời giải, câu hỏi vấn đáp đúng dòng nghi chép) và tự chấm lại.
- Kiểm thử: `ai-check.ts`, `similarity-check.ts`, `metrics-check.ts`, `driver-check.ts` trong `apps/api/scripts`.
- Cron test local: `npx wrangler dev --test-scheduled` rồi `curl localhost:8787/cdn-cgi/handler/scheduled`.

## Deploy (Cloudflare Workers + Neon)

Deploy tự động bằng GitHub Actions (`.github/workflows/deploy.yml`) khi merge vào `main`, hoặc bấm **Run workflow**.
Không có giá trị production nào nằm trong repo: `wrangler.jsonc` giữ cấu hình dev, workflow điền giá trị thật lúc deploy
(`scripts/ci/prepare-wrangler.mjs`) rồi chạy migration, `wrangler deploy` và đồng bộ Worker secrets.

Một lần duy nhất:
1. Tạo database trên [Neon](https://neon.tech) → lấy connection string.
2. `npx wrangler login` → `npx wrangler hyperdrive create code-arena-db --connection-string="<chuỗi Neon, bỏ -pooler>"` → lấy id.
3. Cloudflare → *My Profile → API Tokens → Create Token* → template **Edit Cloudflare Workers**, thêm quyền *Account · Hyperdrive · Edit*.
4. GitHub → *Settings → Secrets and variables → Actions*:

| Loại | Tên | Giá trị |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | token ở bước 3 |
| Secret | `DATABASE_URL` | connection string Neon (dùng cho migration) |
| Secret | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth client Google |
| Secret | `SETTINGS_ENC_KEY` | `openssl rand -base64 32` — **không đổi sau khi đã lưu API key trong Cài đặt** |
| Secret | `BOOTSTRAP_TEACHER_EMAIL` | email giảng viên đầu tiên |
| Secret | `ONLINECOMPILER_API_KEY` | tuỳ chọn |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | `npx wrangler whoami` |
| Variable | `HYPERDRIVE_ID` | id ở bước 2 |
| Variable | `APP_URL` | `https://code-arena.<tên>.workers.dev` (không có `/` cuối) |

5. Google Cloud → OAuth client: thêm `APP_URL` vào *Authorized JavaScript origins* và `APP_URL/api/auth/google/callback` vào *Authorized redirect URIs*.
6. Sau deploy: đăng nhập bằng email giảng viên → **Cài đặt** → nhập key LLM / sandbox (database production là database mới).

## Đổi schema DB

Sửa `apps/api/src/db/schema.ts` → `npm run db:generate` → `npm run db:migrate`.
