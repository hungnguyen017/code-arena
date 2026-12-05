# Code Arena — Thiết kế hệ thống (bản nháp v0.3)

> Nhóm 1.2 — AI chấm điểm và đánh giá mã nguồn. Phạm vi: toàn bộ chức năng của Nhóm 1.2, **trừ** phần phát hiện sao chép (Nhóm 1.1 — chỉ gọi API / giả lập).
> Ưu tiên hiện tại: **demo chạy trọn luồng chính**. Sandbox thật (Judge0) làm sau.

## 1. Quyết định đã chốt

| Hạng mục | Lựa chọn | Ghi chú |
|---|---|---|
| Ngôn ngữ | TypeScript (toàn bộ) | Dùng chung schema giữa FE/BE |
| Backend | Cloudflare Workers + **Hono** | |
| Job nền / hàng đợi | **Cloudflare Workflows** | Chạy từng bước, tự retry, `sleep` để poll Nhóm 1.1 |
| Database | **Neon Postgres** (free) qua **Hyperdrive**, ORM **Drizzle** | Local dev: Postgres trong OrbStack |
| Frontend | React + Vite + **Monaco Editor** | Build ra static assets, **phục vụ chung Worker với API** (cùng origin, không cần CORS) |
| Sandbox | Interface `SandboxRunner` → **onlinecompiler.io** (demo) | Sau thêm `Judge0Runner`, đổi bằng env `SANDBOX_PROVIDER` |
| LLM | **OpenAI** (API tương thích OpenAI) — Structured Outputs (`json_schema`, `strict`) + function calling | Endpoint, API key, model cấu hình trên **màn hình Settings** (mục 8) |
| Nhóm 1.1 | Client gọi HTTP + **Mock 1.1** trong cùng Worker | Base URL, `X-API-Key`, bật/tắt mock trên màn hình Settings |
| Đăng nhập | **OAuth Google** (thư viện `arctic`), session cookie `HttpOnly` | Không lưu mật khẩu — mục 9 |

## 2. Kiến trúc

```
                 Cloudflare
┌──────────────────────────────────────────────────────────┐
│  Pages: web (React)                                       │
│     │ fetch /api/*                                        │
│  Worker: api (Hono) ──────────► Hyperdrive ──► Neon PG    │
│     │ create()                                            │
│  Workflows:                                               │
│    JudgeSubmission   ──► SandboxRunner ──► onlinecompiler.io
│    GradeAssignment   ──► Similarity client ──► Nhóm 1.1 / Mock
│                      ──► AI Harness ──► OpenAI            │
│  Cron Trigger (5 phút): bài tập hết hạn → GradeAssignment │
│  Mock 1.1: /mock/api/v1/similarity/scans                  │
└──────────────────────────────────────────────────────────┘
```

## 3. Luồng chính

### 3.1 Sinh viên nộp bài → chạy test
1. `POST /api/assignments/:id/submissions` → lưu `submissions` (status `queued`) → tạo workflow `JudgeSubmission`.
2. Workflow:
   - `step: run-tests` — `runFunctionTests()` ghép driver vào code SV rồi gọi `SandboxRunner.runTests()` với toàn bộ test case, lưu `test_runs`.
   - `step: metrics` — tính chỉ số tĩnh (mục 6), lưu `code_metrics`.
   - cập nhật `submissions.status = judged`.
3. Frontend poll `GET /api/submissions/:id` để hiện kết quả test.

### 3.1a Chấm kiểu "viết hàm" (LeetCode)
Chỉ còn một chế độ chấm: sinh viên **chỉ viết hàm** theo chữ ký giảng viên khai báo, hệ thống tự gọi hàm với từng test
(không còn chế độ đọc stdin / in stdout).

- **Chữ ký** (`assignments.signature`, `packages/shared/src/signature.ts`): `{ functionName, params: [{name, type}], returnType }`,
  kiểu: `int long double bool string int[] long[] double[] bool[] string[] int[][]` (`long` = `long long` trong C++).
  `signature = null` = bài cũ kiểu stdin → chấm báo lỗi `error` ("dạng cũ, không còn hỗ trợ"), "Chạy thử" trả 400 `legacy_assignment`.
- **Test case**: `input` = mảng JSON các đối số (vd `[[2,7,11,15], 9]`), `expected_output` = giá trị JSON trả về (vd `[0,1]`).
  Khi tạo/sửa bài, backend kiểm tra theo chữ ký (400 kèm lỗi từng test) và lưu dạng **canonical** `serializeValue`:
  JSON không khoảng trắng, double in 6 chữ số thập phân (`2.500000`, `-0` → `0.000000`, làm tròn như `toFixed(6)` của JS),
  bool `true/false`, chuỗi escape như `JSON.stringify`.
- **Ngôn ngữ**: mỗi bài tập cho phép một tập ngôn ngữ (`assignments.languages`, vd `{python,cpp}`). SV chọn C++ hoặc Python trong
  editor; code khung luôn sinh bằng `templateFor(signature, language)` (không lưu). Mỗi bài nộp mang ngôn ngữ riêng
  (`submissions.language`): `POST /assignments/:id/submissions` và `/run` nhận `{ language, sourceCode }`, ngôn ngữ ngoài
  danh sách → 400 `language_not_allowed`. Chấm test, chỉ số code, quét trùng lặp và AI đều dùng ngôn ngữ của bài nộp.
- **Đề bài** (`statement_md`) chỉ gồm mô tả bài toán + ràng buộc — **không** chứa code, chữ ký hay "viết hàm…".
  Ví dụ do UI hiển thị từ test mẫu kiểu LeetCode (`Input: a = 1, b = 2` / `Output: 3`, `formatInput`). Prompt AI tự thêm
  dòng "Sinh viên viết hàm `<signatureLine(signature, ngôn ngữ bài nộp)>`…".
- **Driver** (`apps/api/src/sandbox/driver.ts`, `wrapWithDriver(language, signature, code)`): code gửi sandbox = code SV + driver;
  `submissions.source_code` vẫn là code gốc (chỉ số code, trùng lặp, AI đều dùng bản gốc). stdin của mỗi test = input canonical;
  driver in **duy nhất** `serializeValue(returnType, kết quả)` ra stdout, sandbox so khớp (checker `trim`).
  - *Python*: driver đứng trước, code SV được nhúng dạng chuỗi và chạy bằng `compile(src, "solution.py", "exec")` với
    `__name__ = "solution"` (khối `if __name__ == "__main__"` không chạy) → số dòng trong traceback / SyntaxError đúng như code SV,
    traceback bỏ các frame của driver. stdin được đọc hết trước khi nạp code (`input()` ở top-level gặp EOF, không nuốt test);
    `sys.stdout` trỏ sang stderr trong lúc nạp code và gọi hàm. Đối số được ép theo kiểu (double → `float`), giá trị trả về
    được kiểm tra kiểu (int không nhận `bool`/`float`; double nhận int); sai kiểu → stdout rỗng (WA) + stderr
    "Hàm `solve` trả về kiểu str, cần int". Có hỗ trợ `class Solution` kiểu LeetCode.
  - *C++*: code SV đứng trước (giữ số dòng lỗi biên dịch), driver nối sau: parser JSON tối giản, đối số là biến lvalue đúng kiểu
    (nhận được `T`, `T&`, `const T&`), `dup2` fd 1 → stderr trong lúc gọi hàm (cả `cout` lẫn `printf`), in double đúng quy tắc
    `toFixed(6)`. `#define int long long` của SV vẫn chạy (driver dùng `signed main`, tạm `#undef int` trong phần thư viện).
  - **Verdict**: SV tự viết `main` (C++) → CE "Không viết hàm main…" (không gọi sandbox); Python lỗi cú pháp / không tìm thấy hàm /
    sai số tham số → CE (driver in thông báo sau dòng đánh dấu `__CODE_ARENA_CE__` trên stderr, `applyDriverVerdicts` đổi thành CE);
    C++ sai tên / sai chữ ký → lỗi biên dịch kèm giải thích tiếng Việt; sai kiểu trả về (Python) → WA; exception / crash → RE.
  - "Chạy thử", chấm bài và lời giải mẫu của GV (GV nộp như SV) đều đi qua driver. stdout hiển thị = giá trị trả về đã chuẩn hoá,
    stderr = print của SV / lỗi.
  - Kiểm thử local (python3 + clang++/g++): `apps/api/scripts/driver-check.ts` so output driver với `serializeValue`.
  - Giới hạn đã biết: double ≥ 1e21 in dạng mũ như JS (`1e+21`); output ghi thẳng vào fd 1 trong Python (`os.write(1, …)`) hoặc
    trong constructor biến toàn cục C++ vẫn lọt vào stdout.

### 3.2 Giảng viên kích hoạt chấm (hoặc hết hạn nộp)
Workflow `GradeAssignment(assignmentId)`:
1. `step: scan-create-<lang>` — API Nhóm 1.1 nhận **một ngôn ngữ / scan**: bài nộp **mới nhất** của từng sinh viên được nhóm theo
   ngôn ngữ, mỗi nhóm một `POST /api/v1/similarity/scans` (`template_code = templateFor(signature, lang)`) → bài C++ chỉ so với
   bài C++. Các scan của một lần chạy có chung `similarity_scans.batch_id` và cột `language`.
2. Vòng lặp: `step.sleep` → `step: scan-poll-<lang>-N` cho từng scan còn `processing` cho đến `done`
   (timeout → `timeout`, chấm tiếp không có dữ liệu 1.1 cho ngôn ngữ đó). Khi `done` lưu `similarity_results` trong cùng step.
3. Đọc kết quả: chấm AI tìm kết quả của bài trong các scan `done` cùng `batch_id`; bảng điểm dùng lần quét gần nhất
   (mọi scan cùng batch); `GET /assignments/:id/grading` tóm tắt các scan: status = tệ nhất (failed > timeout > processing > done),
   requestedAt = sớm nhất, completedAt = muộn nhất (null nếu còn scan chưa xong). Bộ dữ liệu thực nghiệm dùng scan `done`
   mới nhất theo (bài tập, ngôn ngữ).
4. Với mỗi bài: `step: ai-grade:<submissionId>` → AI Harness (mục 5) → lưu `grading_runs` + `grades`.
   - Bài **bị gắn cờ** theo luật trong Settings (mục 8.2) → `grades.review_status = pending_review`, có `viva_questions`.
   - Ngược lại → `review_status = auto`.

### 3.3 Giảng viên xem bảng điểm
`GET /api/assignments/:id/gradebook` — mỗi dòng: sinh viên, kết quả test, điểm từng tiêu chí, tổng điểm, cờ nghi chép, link `report_url` sang Nhóm 1.1, câu hỏi vấn đáp. Giảng viên duyệt / sửa điểm qua `PATCH /api/grades/:submissionId`.

## 4. Database (Postgres)

```
users            id, name, email(unique), avatar_url, role('teacher'|'student'), created_at

oauth_accounts   provider('google'), provider_user_id, user_id, created_at
                 PK(provider, provider_user_id)   -- enum còn giá trị github cũ, không dùng

sessions         id(token hash), user_id, expires_at, created_at

settings         key(PK), value(jsonb), is_secret(bool), updated_by, updated_at
                 -- secret (API key) được mã hoá AES-GCM bằng Worker secret SETTINGS_ENC_KEY

assignment_settings  assignment_id(PK), plagiarism_rule(jsonb)   -- ghi đè luật gắn cờ (tuỳ chọn)

assignments      id, code('BT01'), title, statement_md,     -- đề chỉ mô tả bài toán + ràng buộc (không code)
                 languages(language[]),                    -- ngôn ngữ SV được chọn; code khung = templateFor(signature, lang)
                 signature(jsonb),                         -- chữ ký hàm SV viết; null = bài cũ kiểu stdin (không còn chấm)
                 reference_solution,                       -- dùng để phát hiện lộ đáp án
                 time_limit_ms, memory_limit_mb, deadline_at,
                 grading_status('open'|'grading'|'graded'), created_by, created_at

test_cases       id, assignment_id, ord, input, expected_output,  -- input = mảng JSON đối số, expected = giá trị trả về (canonical)
                 is_sample(bool),                          -- sample: SV thấy được
                 note                                      -- vd "test biên"

rubric_criteria  id, assignment_id, ord, key('correctness'), name, description, max_points

submissions      id, assignment_id, student_id, language, source_code,   -- language: ngôn ngữ SV chọn khi nộp
                 status('queued'|'running'|'judged'|'error'), created_at

test_runs        id, submission_id, test_case_id,
                 verdict('AC'|'WA'|'TLE'|'MLE'|'RE'|'CE'),
                 time_ms, memory_kb, stdout_excerpt, stderr_excerpt

code_metrics     submission_id(PK), loc, sloc, comment_lines, max_nesting_depth,
                 function_count, longest_function_lines, style_issues(jsonb)

similarity_scans id, assignment_id, batch_id, language,  -- một scan / ngôn ngữ; các scan cùng lần quét chung batch_id
                 external_scan_id, status, requested_at, completed_at, raw(jsonb)

similarity_results id, scan_id, submission_id, max_similarity, matched_with_submission_id,
                 matched_lines(jsonb), ai_explanation, risk_level, report_url

grading_runs     id, submission_id, plan('A'|'B'|'C'), prompt_version('v1'|'v2'|'v3'),
                 model, attempts, self_check_log(jsonb), output(jsonb),
                 total_score, prompt_tokens, completion_tokens, latency_ms,
                 experiment_run_id(nullable), created_at

grades           submission_id(PK), grading_run_id, total_score,
                 review_status('auto'|'pending_review'|'approved'|'overridden'),
                 teacher_score(nullable), teacher_note, updated_at

-- phục vụ thực nghiệm (làm sau demo)
ground_truth_scores  submission_id, criterion_id, points
experiment_runs      id, plan, prompt_version, repeat_index, started_at
```

`grading_runs` lưu **mọi** lần chấm (kể cả thực nghiệm); `grades` trỏ tới lần chấm chính thức.

## 5. AI Harness

### 5.1 Output schema (Structured Outputs, strict)
```json
{
  "criteria": [
    { "key": "correctness", "score": 4.5, "max_score": 5, "reasoning": "..." }
  ],
  "total_score": 8.0,
  "feedback_for_student": { "strengths": ["..."], "weaknesses": ["..."], "suggestions": ["..."] },
  "plagiarism_flag": false,
  "viva_questions": [
    { "question": "...", "target_lines": { "from_line": 12, "to_line": 34 }, "expected_answer": "..." }
  ]
}
```

### 5.2 Tools (function calling)
| Tool | Trả về |
|---|---|
| `xem_ket_qua_chay_test()` | số test đúng / tổng, verdict từng test, thời gian, bộ nhớ |
| `xem_thong_so_code()` | `code_metrics` |
| `lay_bao_cao_tu_nhom_1_1()` | `max_similarity`, `risk_level`, `matched_lines`, `ai_explanation` |

### 5.3 Self-check (code kiểm, không nhờ AI)
1. `Σ criteria.score == total_score` (sai số 0.01).
2. `0 ≤ score ≤ max_score` với mọi tiêu chí; đủ và đúng `key` theo rubric.
3. Feedback không chứa khối code: chặn ``` fence / dòng giống code > N dòng; so độ giống với `reference_solution` (n-gram token).
4. Nếu có cờ 1.1: 2–3 câu hỏi, mỗi `target_lines` nằm trong `matched_lines`.
5. Vi phạm → gửi lại danh sách lỗi cho model, chấm lại, tối đa 3 lần. Vẫn sai → `grades.review_status = pending_review`.

### 5.4 Ba phương án thực nghiệm
| Plan | Prompt | Đầu vào | Tools | Self-check |
|---|---|---|---|---|
| A | v1 | đề + code | không | không |
| B | v2 | đề + code + kết quả sandbox + metrics (nhồi vào prompt) | không | không |
| C | v3 | đề + code + rubric | có (3 tools) | có |

Prompt lưu file `prompts/v1.md`, `v2.md`, `v3.md` (versioned trong git).

## 6. Static metrics (nhẹ, chạy trong Worker)
- `loc`, `sloc`, `comment_lines`, `function_count`, `longest_function_lines`.
- `max_nesting_depth`: Python theo thụt lề của `for/while/if/with/try`; C++ theo độ sâu `{}` của khối điều khiển (sau khi bỏ chuỗi và comment).
- `style_issues`: dòng > 100 ký tự, trộn tab/space, khoảng trắng cuối dòng, tên biến 1 ký tự ngoài vòng lặp, sai quy ước đặt tên (snake_case cho Python).

## 7. API (Hono)

| Method | Path | Ai dùng | Mô tả |
|---|---|---|---|
| GET | `/api/auth/google` | all | Bắt đầu đăng nhập OAuth |
| GET | `/api/auth/google/callback` | all | OAuth callback, tạo session |
| POST | `/api/auth/logout` | all | Đăng xuất |
| GET | `/api/auth/me` | all | User hiện tại |
| GET/PUT | `/api/settings` | GV | Đọc / lưu cấu hình (secret bị che) |
| POST | `/api/settings/test/{llm,similarity,sandbox}` | GV | Kiểm tra kết nối |
| GET/POST | `/api/assignments` | GV/SV | Danh sách / tạo bài tập |
| GET/PATCH | `/api/assignments/:id` | GV/SV | Chi tiết (SV không thấy test ẩn, lời giải mẫu) / sửa |
| PUT | `/api/assignments/:id/test-cases` | GV | Ghi đè bộ test |
| PUT | `/api/assignments/:id/rubric` | GV | Ghi đè rubric (tổng max = 10) |
| POST | `/api/assignments/:id/run` | SV | Chạy thử với test mẫu (không lưu) |
| POST | `/api/assignments/:id/submissions` | SV | Nộp bài |
| GET | `/api/submissions/:id` | GV/SV | Trạng thái, kết quả test, nhận xét AI (SV chỉ thấy sau khi chấm) |
| POST | `/api/assignments/:id/grade` | GV | Kích hoạt chấm (quét 1.1 + AI) |
| GET | `/api/assignments/:id/gradebook` | GV | Bảng điểm |
| PATCH | `/api/grades/:submissionId` | GV | Duyệt / sửa điểm |
| POST | `/mock/api/v1/similarity/scans` | hệ thống | Mock 1.1 — tạo scan |
| GET | `/mock/api/v1/similarity/scans/:id` | hệ thống | Mock 1.1 — kết quả |

## 8. Màn hình Settings (giảng viên)

Mọi cấu hình đọc từ bảng `settings` (cache ngắn trong Worker), **không hard-code**. API key chỉ ghi, không bao giờ trả lại nguyên văn (hiện dạng `sk-…abcd`).

### 8.1 AI (LLM)
| Trường | Mặc định | Ghi chú |
|---|---|---|
| Base URL | `https://api.openai.com/v1` | Đổi được sang endpoint tương thích OpenAI khác |
| API key | — | Mã hoá khi lưu |
| Model chấm điểm | chọn từ danh sách | Nút **Test connection** gọi `GET /models` để nạp danh sách và kiểm tra key |
| Model cho thực nghiệm | = model chấm điểm | Cho phép dùng model khác khi chạy A/B/C |
| Temperature | `0` | |
| Max retries self-check | `3` | |
| Prompt version mặc định | `v3` | |

### 8.2 Luật gắn cờ nghi chép
| Trường | Mặc định |
|---|---|
| Gắn cờ khi `risk_level` thuộc | `["high"]` (tick chọn low / medium / high) |
| **hoặc** `max_similarity ≥` | `80` (%), để trống = không dùng |
| Số câu hỏi vấn đáp | `3` (2–3) |

Mỗi bài tập có thể ghi đè luật này (`assignment_settings`).

### 8.2b Tài khoản
Danh sách email giảng viên (`teacher_emails`).

### 8.3 Nhóm 1.1
Base URL, `X-API-Key`, chu kỳ poll (mặc định 4s), timeout (10 phút), **bật Mock** (mặc định bật). Nút **Test connection**.

### 8.4 Sandbox
Provider (`onlinecompiler` | `judge0`), base URL, API key, time limit / memory limit mặc định. Nút **Chạy thử** (Hello World C++ và Python).

## 9. Đăng nhập & phân quyền
- **OAuth 2.0 với Google**, dùng thư viện `arctic` (nhẹ, chạy trên Workers). Không lưu mật khẩu → không tốn CPU hash.
- Luồng: `GET /api/auth/google` → redirect sang Google (kèm `state` + PKCE) → `GET /api/auth/google/callback` → đổi code lấy token → lấy email, tên, avatar → tạo/tìm user → tạo session.
- Ghép tài khoản theo **email Google đã xác minh** (`email_verified` trong ID token).
- Session: token ngẫu nhiên trong cookie `HttpOnly; Secure; SameSite=Lax`, lưu hash trong `sessions`, hạn 7 ngày.
- **Vai trò:**
  - Mặc định mọi user mới là `student`.
  - Settings có danh sách **email giảng viên** (`teacher_emails`); email nằm trong danh sách → `teacher`.
  - Bootstrap: biến môi trường `BOOTSTRAP_TEACHER_EMAIL` cho tài khoản giảng viên đầu tiên.
- OAuth client ID/secret lưu bằng **Worker secrets** (`GOOGLE_CLIENT_ID/SECRET`) — cần có trước khi đăng nhập nên không để trong Settings.
- Cần đăng ký OAuth app với callback cho cả local (`http://localhost:8787/...`) và production.
- Middleware Hono kiểm tra vai trò cho từng nhóm route.

## 10. Cấu trúc repo

```
code-arena/
├── apps/
│   ├── api/          # Worker: Hono routes, Workflows, AI harness, sandbox, mock 1.1
│   └── web/          # React + Vite + Monaco
├── packages/
│   └── shared/       # Zod schemas, types dùng chung
├── prompts/          # v1.md, v2.md, v3.md
├── experiments/      # bộ 20–30 bài mẫu + điểm chuẩn, script chạy A/B/C
└── docs/
```

## 11. Còn mở / rủi ro
- Kiểm tra lại giới hạn gói free (Workers, Workflows, Neon, onlinecompiler.io) khi bắt đầu code.
- Model mặc định: chọn trong Settings sau khi Test connection (dùng model nhỏ khi dev, model mạnh khi chạy thực nghiệm).
