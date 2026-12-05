# Code Arena

A system for submitting programming assignments, running tests automatically and AI grading (Group 1.2). Design: [docs/design.md](docs/design.md).

## Structure

```
apps/api        Cloudflare Worker (Hono) API, OAuth, Workflows, AI harness; also serves the web build
apps/web        React + Vite
packages/shared Shared Zod schemas
```

API layers (`apps/api/src`):

```
routes/        HTTP only: validate input (Zod), call a service, return JSON. Handlers are one-liners.
services/      Business rules; throw AppError (lib/errors.ts). Built per request by createServices(db, env) → c.var.services.
repositories/  All Drizzle queries, one per aggregate; take Db or a transaction (repos.transaction(tx => …)).
mappers/       DB row → API DTO.
workflows/     Cloudflare Workflows (judge, grade-assignment) orchestrating services/repositories.
ai/ sandbox/ similarity/ metrics/   Integrations and pure logic.
```

## Running locally

Requirements: Node 22+, Docker (OrbStack).

```bash
npm install
npm run db:up            # local Postgres on port 5433
npm run db:migrate
cp apps/api/.dev.vars.example apps/api/.dev.vars   # fill in the OAuth client id/secret
npm run dev:api          # Worker at http://localhost:8787
npm run dev:web          # Web at http://localhost:5180 (proxy /api → 8787)
```

Open http://localhost:5180.

## Google sign-in (OAuth)

1. [Google Cloud Console](https://console.cloud.google.com/) → create or select a project.
2. **APIs & Services → OAuth consent screen**: User type **External**, fill in the app name + email; under *Test users* add the emails allowed to sign in while the app is in Testing mode.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID** → *Web application*:
   - Authorized JavaScript origins: `http://localhost:5180`
   - Authorized redirect URIs: `http://localhost:5180/api/auth/google/callback`
   - When deploying, also add the real domain, e.g. `https://code-arena.<you>.workers.dev` and `https://code-arena.<you>.workers.dev/api/auth/google/callback`.
4. Copy the Client ID / Client secret into `apps/api/.dev.vars` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), set `BOOTSTRAP_TEACHER_EMAIL` to your email so the first account is a teacher, then restart `npm run dev:api`.
5. Production: `npx wrangler secret put GOOGLE_CLIENT_ID` (and `GOOGLE_CLIENT_SECRET`), and set `APP_URL` in `wrangler.jsonc` to the real domain.

## Environment variables (`apps/api/.dev.vars`)

| Variable | Meaning |
|---|---|
| `GOOGLE_CLIENT_ID/SECRET` | Google OAuth client |
| `BOOTSTRAP_TEACHER_EMAIL` | Email that always has teacher rights |
| `SETTINGS_ENC_KEY` | AES-256 key that encrypts API keys in the `settings` table; generate with `openssl rand -base64 32`. **Changing the key means re-entering the API keys.** |
| `ONLINECOMPILER_API_KEY` | Optional; used when Settings has no sandbox key yet |

The remaining settings (LLM, Group 1.1, sandbox, flagging rules, teacher emails) are edited on the teacher's **Cài đặt** (Settings) page.

## Assignments & running tests ("write a function" style)

Students **only write a function** matching the signature declared by the teacher (e.g. `solve(a: long, b: long) -> long`); the system attaches a driver
that calls the function with each test and compares the return value. There is no `main` and no reading input / printing results (print/cout used for debugging is
redirected to stderr). Test case: input = JSON array of arguments (`[1, 2]`, `[[2,7,11,15], 9]`), output = JSON return value
(`3`, `[0,1]`, `"abc"`, `true`); doubles are compared to 6 decimal places. Details: [docs/design.md §3.1a](docs/design.md).

- **Languages**: each assignment allows a set of languages (`languages`, e.g. C++ and Python); students pick a language in the editor, the starter code
  is generated from the signature (`templateFor(signature, language)`), and each submission stores its own language.
- **Starter code with editable regions** (optional, per language): the teacher writes the whole file (structs, helpers, pre-written code)
  and marks the parts students may change with `// @student-begin` … `// @student-end` (`#` in Python). Outside those regions the editor is
  locked, and the API rebuilds the code from the teacher's template + the student's regions (a submission that changed locked lines is
  rejected with `invalid_starter_regions`). Metrics, AI grading and the Group 1.1 template only consider the student's lines.
  Logic: `packages/shared/src/starter.ts`. Without a custom starter, the generated template is used and the whole file is editable.
- **Upload**: besides typing in the editor, students can upload or drag-and-drop one source file (`.py`, `.cpp`/`.cc`/`.cxx`);
  the language is detected from the extension (must be allowed by the assignment), the file is loaded into the editor (≤ 100 000 chars),
  then "Chạy thử" / "Nộp bài" work as usual.
- **Statement** only describes the problem + constraints, with no code / signature; examples are shown from the sample tests, LeetCode style
  (`Input: a = 1, b = 2`, `Output: 3`).

- Sandbox: onlinecompiler.io (`apps/api/src/sandbox`), driver in `apps/api/src/sandbox/driver.ts`.
- Driver tests run real `python3` and `clang++`/`g++` (skipped when missing): `npm test`.
- Old stdin/stdout assignments (`signature = null`) can no longer be graded.
- **Rubric**: criteria with max points (total 10). Each criterion can have optional **level descriptions**
  (e.g. `1 → "Sai hầu hết test"`, `4 → "Đúng mọi test"`). They are display only: shown on the assignment page and given to the AI as guidance.

## AI grading

The teacher clicks **Chấm bài** ("Grade"), or the cron job runs it when the deadline passes, which starts the workflow `grade-assignment`:
send each student's latest submission to Group 1.1 for similarity scanning (one scan per language, so C++ submissions are only compared with C++)
→ AI grades each submission against the rubric → gradebook.
Submissions flagged for suspected copying, or whose self-check failed, **wait for teacher review** before the student sees the grade.

- **Group 1.1**: Settings (**Cài đặt**) → *Kết nối Nhóm 1.1* → enable *Dùng Mock 1.1* to use the built-in simulator
  (`/api/mock/1.1/api/v1/similarity/scans`). Example request/response: `docs/nhom-1.1-mock-response.json`.
- **LLM**: Settings → *AI chấm điểm* → enter the OpenAI API key + model. Without a key, use the fake LLM:
  ```bash
  node apps/api/scripts/llm-stub.mjs   # http://localhost:8899/v1, key "stub", model "stub-grader"
  ```
- **AI Harness** (`apps/api/src/ai`): prompts `v1`/`v2`/`v3` ↔ plans A/B/C, 3 tools
  (`xem_ket_qua_chay_test`, `xem_thong_so_code`, `lay_bao_cao_tu_nhom_1_1`), structured output,
  self-check (score sum, exceeding max, leaked solution, viva questions on the suspected lines) and automatic regrading.
- Test the cron locally: `npx wrangler dev --test-scheduled` then `curl localhost:8787/cdn-cgi/handler/scheduled`.

## Tests

```bash
npm test                                   # vitest: apps/api/test (AI harness, metrics, similarity mock, driver)
npm -w @code-arena/api run test:watch
cd apps/api && npx vitest run test/ai.test.ts   # one file
```

`apps/api/scripts/llm-stub.mjs` is not a test: it is a fake OpenAI server for demoing AI grading without an API key.
`scripts/ci/*.mjs` are used by the deploy workflow only.

## Deploy (Cloudflare Workers + Neon)

Deployment is automatic via GitHub Actions (`.github/workflows/deploy.yml`) on merge to `main`, or via **Run workflow**.
No production values live in the repo: `wrangler.jsonc` holds the dev config, and the workflow fills in real values at deploy time
(`scripts/ci/prepare-wrangler.mjs`), then runs migrations, `wrangler deploy` and syncs the Worker secrets.

One-time setup:
1. Create a database on [Neon](https://neon.tech) and copy the connection string.
2. `npx wrangler login` → `npx wrangler hyperdrive create code-arena-db --connection-string="<Neon connection string, without -pooler>"` and note the id.
3. Cloudflare → *My Profile → API Tokens → Create Token* → template **Edit Cloudflare Workers**, add the permission *Account · Hyperdrive · Edit*.
4. GitHub → *Settings → Secrets and variables → Actions*:

| Type | Name | Value |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | token from step 3 |
| Secret | `DATABASE_URL` | Neon connection string (used for migrations) |
| Secret | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth client |
| Secret | `SETTINGS_ENC_KEY` | `openssl rand -base64 32` — **do not change after API keys have been saved in Settings** |
| Secret | `BOOTSTRAP_TEACHER_EMAIL` | first teacher's email |
| Secret | `ONLINECOMPILER_API_KEY` | optional |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | `npx wrangler whoami` |
| Variable | `HYPERDRIVE_ID` | id from step 2 |
| Variable | `APP_URL` | `https://code-arena.<name>.workers.dev` (no trailing `/`) |

5. Google Cloud → OAuth client: add `APP_URL` to *Authorized JavaScript origins* and `APP_URL/api/auth/google/callback` to *Authorized redirect URIs*.
6. After deploying: sign in with the teacher email → **Cài đặt** (Settings) → enter the LLM / sandbox keys (the production database is a fresh database).

## Changing the DB schema

Edit `apps/api/src/db/schema.ts` → `npm run db:generate` → `npm run db:migrate`.
