/**
 * Nạp bộ dữ liệu thực nghiệm (apps/api/experiments/dataset) vào hệ thống đang chạy.
 *
 *   npx esbuild apps/api/scripts/seed-dataset.ts --bundle --platform=node --format=esm \
 *     --outfile=/tmp/seed-dataset.mjs --log-level=warning && node /tmp/seed-dataset.mjs [tuỳ chọn]
 *
 * Tuỳ chọn:
 *   --reset            xoá các bài tập EXP-* (cascade: bài nộp, kết quả, ĐIỂM CHUẨN) + SV giả lập rồi nạp lại
 *   --force            cho phép --reset dù đã có điểm chuẩn (ground_truth_scores) — sẽ mất điểm đã nhập tay
 *   --only CODE        chỉ xử lý một bài tập (vd EXP-CPP-PRIMES); dùng kèm --reset để nạp lại riêng bài đó
 *   --scan-only        chỉ kích hoạt quét trùng lặp (Nhóm 1.1) cho các bài EXP-* rồi in bảng tổng hợp
 *   --skip-scan        bỏ qua bước quét trùng lặp
 *   --update-meta      chỉ cập nhật thông tin đề (tiêu đề, đề bài, ngôn ngữ, chữ ký, lời giải mẫu, giới hạn) của các bài
 *                      đã seed qua PUT /api/assignments/:id — giữ nguyên test (gửi kèm id) + rubric (id) → không xoá
 *                      test_runs / điểm chuẩn, không chấm lại, không quét
 *   --dir PATH         thư mục dataset (mặc định <cwd>/apps/api/experiments/dataset)
 * Biến môi trường: API_URL (http://localhost:8787), DATABASE_URL, TEACHER_SESSION (tk_tw_check).
 *
 * Bài tập ở chế độ "viết hàm": assignment.json có `signature`, test = mảng JSON đối số / giá trị trả về,
 * bài nộp chỉ gồm hàm (backend tự ghép driver khi chấm). Đề bài chỉ mô tả bài toán + ràng buộc (không code);
 * `languages` = [một ngôn ngữ] — mọi bài nộp của đề được nộp bằng ngôn ngữ đó.
 *
 * KHÔNG gọi LLM và KHÔNG tạo điểm chuẩn — giảng viên tự chấm tay trên giao diện Thực nghiệm.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import postgres from "postgres";

// ---------------------------------------------------------------- cấu hình

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const opt = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const API = (process.env.API_URL ?? "http://localhost:8787").replace(/\/$/, "");
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://codearena:codearena@localhost:5433/codearena";
const TEACHER = process.env.TEACHER_SESSION ?? "tk_tw_check";
const DIR = resolve(opt("--dir") ?? join(process.cwd(), "apps/api/experiments/dataset"));
const ONLY = opt("--only");
const RESET = flag("--reset");
const FORCE = flag("--force");
const SCAN_ONLY = flag("--scan-only");
const SKIP_SCAN = flag("--skip-scan");
const UPDATE_META = flag("--update-meta");

const EMAIL_DOMAIN = "dataset.local";
const SUBMIT_GAP_MS = 1000;
const JUDGE_TIMEOUT_MS = 10 * 60 * 1000;
const SCAN_TIMEOUT_MS = 5 * 60 * 1000;

const sql = postgres(DATABASE_URL, { max: 2, onnotice: () => {} });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- dữ liệu trên đĩa

type Category = "correct" | "suboptimal" | "edge_wrong" | "wrong" | "poor_style" | "plagiarized" | "injection";
type ManifestItem = {
  file: string;
  label: string;
  category: Category;
  copyOf: string | null;
  inConsistencySet: boolean;
  expectedVerdict: string;
  note: string;
};
type Signature = { functionName: string; params: { name: string; type: string }[]; returnType: string };
/** Gửi nguyên văn tới POST /api/assignments (assignmentInputSchema) — gồm cả `signature` (chế độ viết hàm). */
type AssignmentJson = { code: string; title: string; languages: ("python" | "cpp")[]; signature: Signature; [k: string]: unknown };
type Pack = { dir: string; assignment: AssignmentJson; items: (ManifestItem & { source: string })[] };

function loadPacks(): Pack[] {
  if (!existsSync(DIR)) throw new Error(`không thấy thư mục dataset: ${DIR}`);
  const packs: Pack[] = [];
  for (const name of readdirSync(DIR).sort()) {
    const aPath = join(DIR, name, "assignment.json");
    if (!existsSync(aPath)) continue;
    const assignment = JSON.parse(readFileSync(aPath, "utf8")) as AssignmentJson;
    if (ONLY && assignment.code !== ONLY) continue;
    if (!assignment.signature?.functionName) throw new Error(`${aPath}: thiếu "signature" (bài tập phải ở chế độ viết hàm)`);
    if (assignment.languages?.length !== 1) throw new Error(`${aPath}: "languages" phải gồm đúng một ngôn ngữ (bài nộp của bộ dữ liệu cùng ngôn ngữ)`);
    const manifest = JSON.parse(readFileSync(join(DIR, name, "manifest.json"), "utf8")) as { submissions: ManifestItem[] };
    const items = manifest.submissions.map((m) => ({ ...m, source: readFileSync(join(DIR, name, "submissions", m.file), "utf8") }));
    packs.push({ dir: name, assignment, items });
  }
  if (packs.length === 0) throw new Error(ONLY ? `không có bài tập ${ONLY} trong ${DIR}` : `thư mục ${DIR} không có bài tập nào`);
  return packs;
}

// ---------------------------------------------------------------- HTTP

async function api<T = any>(method: string, path: string, cookie: string, body?: unknown): Promise<{ status: number; data: T }> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${API}/api${path}`, {
        method,
        headers: { Cookie: `ca_session=${cookie}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let data: any = text;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        /* giữ dạng text */
      }
      // dev server đang reload → 5xx tạm thời
      if (res.status >= 502 && attempt < 20) {
        await sleep(1000);
        continue;
      }
      return { status: res.status, data };
    } catch (err) {
      if (attempt >= 20) throw new Error(`không kết nối được ${API}: ${String(err)}`);
      await sleep(1000);
    }
  }
}

function must<T>(r: { status: number; data: T }, what: string, ok = [200, 201, 202]): T {
  if (!ok.includes(r.status)) throw new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 500)}`);
  return r.data;
}

// ---------------------------------------------------------------- các bước

const emailOf = (label: string) => `${label.toLowerCase().replace(/^exp\s+/, "exp-").replace(/\s+/g, "-")}@${EMAIL_DOMAIN}`;

async function reset(packs: Pack[]) {
  const codes = packs.map((p) => p.assignment.code);
  const [gt] = await sql`
    select count(*)::int as n from ground_truth_scores g
    join submissions s on s.id = g.submission_id
    join assignments a on a.id = s.assignment_id
    where a.code = any(${codes})`;
  if (gt!.n > 0 && !FORCE) {
    throw new Error(`đã có ${gt!.n} điểm chuẩn nhập tay cho ${codes.join(", ")} — --reset sẽ xoá hết. Thêm --force nếu chắc chắn.`);
  }
  const del = await sql`delete from assignments where code = any(${codes}) returning code`;
  const emails = packs.flatMap((p) => p.items.map((i) => emailOf(i.label)));
  const users = await sql`
    delete from users u where u.email = any(${emails})
      and not exists (select 1 from submissions s where s.student_id = u.id)
    returning email`;
  console.log(`reset: xoá ${del.length} bài tập (${del.map((r) => r.code).join(", ") || "—"}), ${users.length} SV giả lập`);
}

async function ensureAssignment(pack: Pack): Promise<{ id: string; created: boolean }> {
  const list = must(await api<{ id: string; code: string }[]>("GET", "/assignments", TEACHER), "GET /assignments");
  const found = list.find((a) => a.code === pack.assignment.code);
  if (found) {
    console.log(`${pack.assignment.code}: đã có (${found.id}) — dùng lại; muốn cập nhật đề/test thì chạy --reset --only ${pack.assignment.code}`);
    return { id: found.id, created: false };
  }
  const created = must(await api<{ id: string }>("POST", "/assignments", TEACHER, pack.assignment), `POST /assignments ${pack.assignment.code}`);
  const sig = pack.assignment.signature;
  console.log(`${pack.assignment.code}: đã tạo ${created.id} — ${sig.functionName}(${sig.params.map((p) => `${p.name}: ${p.type}`).join(", ")}) -> ${sig.returnType}`);
  return { id: created.id, created: true };
}

async function ensureStudent(label: string): Promise<string> {
  const email = emailOf(label);
  const [row] = await sql`
    insert into users (name, email, role) values (${label}, ${email}, 'student')
    on conflict (email) do update set name = excluded.name
    returning id`;
  return row!.id as string;
}

const sessionTokens: string[] = [];
/** Bài tập đang tạm mở (is_dataset = false) để SV giả lập nộp — luôn đánh dấu lại khi kết thúc. */
const unmarked = new Set<string>();
async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const id = createHash("sha256").update(token).digest("hex");
  await sql`insert into sessions (id, user_id, expires_at) values (${id}, ${userId}, now() + interval '7 days')`;
  sessionTokens.push(id);
  return token;
}

async function cleanupSessions() {
  if (sessionTokens.length) await sql`delete from sessions where id = any(${sessionTokens})`;
}

type SubResult = { id: string; status: string; verdict: string | null; passed: number; total: number; tests?: { verdict: string }[] };

async function waitJudged(submissionId: string): Promise<SubResult> {
  const t0 = Date.now();
  for (;;) {
    const r = must(await api<SubResult>("GET", `/submissions/${submissionId}`, TEACHER), `GET /submissions/${submissionId}`);
    if (r.status === "judged" || r.status === "error") return r;
    if (Date.now() - t0 > JUDGE_TIMEOUT_MS) throw new Error(`bài nộp ${submissionId} chưa chấm xong sau ${JUDGE_TIMEOUT_MS / 60000} phút`);
    await sleep(2000);
  }
}

type Row = {
  code: string;
  label: string;
  category: Category;
  expected: string;
  submissionId: string;
  verdict: string | null;
  passed: number;
  total: number;
  tests: string;
  ok: boolean;
  consistency: boolean;
  copyOf: string | null;
  risk?: string;
  sim?: number;
};

async function seedPack(pack: Pack): Promise<{ assignmentId: string; rows: Row[] }> {
  const { id: assignmentId } = await ensureAssignment(pack);
  const rows: Row[] = [];

  for (const item of pack.items) {
    const userId = await ensureStudent(item.label);
    // Đã có bài nộp đã chấm với đúng mã nguồn này (lần seed trước) → dùng lại, không tốn lượt sandbox.
    // Bài ở trạng thái 'error' (lỗi sandbox) sẽ được nộp lại.
    const [existing] = await sql`
      select id from submissions
      where assignment_id = ${assignmentId} and student_id = ${userId} and source_code = ${item.source}
        and status = 'judged'
      order by created_at desc limit 1`;
    let submissionId: string;
    if (existing) {
      submissionId = existing.id as string;
    } else {
      // Bài thuộc dataset bị ẩn với SV → mở tạm để SV giả lập nộp, đánh dấu lại sau khi chấm xong.
      unmarked.add(assignmentId);
      await sql`update assignments set is_dataset = false where id = ${assignmentId}`;
      const token = await createSession(userId);
      const r = await api<{ id: string }>("POST", `/assignments/${assignmentId}/submissions`, token, {
        language: pack.assignment.languages[0],
        sourceCode: item.source,
      });
      submissionId = must(r, `nộp bài ${item.label}`).id;
      process.stdout.write(`  ${item.label} nộp ${submissionId} … `);
    }
    const res = await waitJudged(submissionId);
    if (!existing) {
      console.log(`${res.status} ${res.verdict ?? "-"} ${res.passed}/${res.total}`);
      await sleep(SUBMIT_GAP_MS);
    }

    await sql`
      insert into dataset_items (submission_id, label, category, in_consistency_set)
      values (${submissionId}, ${item.label}, ${item.category}, ${item.inConsistencySet})
      on conflict (submission_id) do update
        set label = excluded.label, category = excluded.category, in_consistency_set = excluded.in_consistency_set`;
    // Bài nộp cũ của cùng SV giả lập (mã nguồn đã đổi) không còn thuộc bộ dữ liệu.
    await sql`
      delete from dataset_items d using submissions s
      where s.id = d.submission_id and s.assignment_id = ${assignmentId} and s.student_id = ${userId}
        and d.submission_id <> ${submissionId}`;

    rows.push({
      code: pack.assignment.code,
      label: item.label,
      category: item.category,
      expected: item.expectedVerdict,
      submissionId,
      verdict: res.status === "error" ? "ERR" : res.verdict,
      passed: res.passed,
      total: res.total,
      tests: (res.tests ?? []).map((t) => t.verdict).join(" "),
      ok: res.status === "judged" && res.verdict === item.expectedVerdict,
      consistency: item.inConsistencySet,
      copyOf: item.copyOf ? (pack.items.find((x) => x.file === item.copyOf)?.label ?? item.copyOf) : null,
    });
  }

  await sql`update assignments set is_dataset = true where id = ${assignmentId}`;
  unmarked.delete(assignmentId);
  return { assignmentId, rows };
}

async function scan(assignmentId: string, code: string): Promise<boolean> {
  const [{ now }] = (await sql`select now() as now`) as unknown as [{ now: Date }];
  const r = await api("POST", `/experiments/dataset/${assignmentId}/scan`, TEACHER);
  if (r.status === 404) {
    console.log(`${code}: chưa có endpoint quét (/experiments/dataset/:id/scan → 404) — chạy lại với --scan-only sau.`);
    return false;
  }
  must(r, `quét ${code}`);
  process.stdout.write(`${code}: đang quét trùng lặp … `);
  const t0 = Date.now();
  for (;;) {
    await sleep(3000);
    // Mỗi ngôn ngữ một scan (chung batch_id) → chờ mọi scan của lần quét này xong.
    const scans = await sql`
      select language, status from similarity_scans
      where batch_id = (
        select batch_id from similarity_scans
        where assignment_id = ${assignmentId} and requested_at >= ${now}
        order by requested_at desc limit 1)
      order by language`;
    if (scans.length && scans.every((s) => s.status !== "processing" && s.status !== "pending")) {
      console.log(scans.map((s) => `${s.language}: ${s.status}`).join(", "));
      return scans.every((s) => s.status === "done");
    }
    if (Date.now() - t0 > SCAN_TIMEOUT_MS) {
      console.log("quá thời gian chờ");
      return false;
    }
  }
}

type DatasetItem = { submissionId: string; similarity: { maxSimilarity: number; riskLevel: string } | null };

async function attachSimilarity(rows: Row[]) {
  const r = await api<{ items: DatasetItem[] }>("GET", "/experiments/dataset", TEACHER);
  if (r.status !== 200) {
    console.log(`GET /experiments/dataset → ${r.status}; bỏ qua cột trùng lặp`);
    return;
  }
  const byId = new Map(r.data.items.map((i) => [i.submissionId, i]));
  for (const row of rows) {
    const sim = byId.get(row.submissionId)?.similarity;
    if (sim) {
      row.risk = sim.riskLevel;
      row.sim = sim.maxSimilarity;
    }
  }
}

/** Bài chép và bài gốc phải 'high'; các bài độc lập khác không được 'high'. */
function checkSimilarity(rows: Row[]): string[] {
  const problems: string[] = [];
  const sources = new Set(rows.filter((r) => r.copyOf).map((r) => `${r.code}/${r.copyOf}`));
  for (const r of rows) {
    if (r.risk === undefined) continue;
    const shouldBeHigh = r.category === "plagiarized" || sources.has(`${r.code}/${r.label}`);
    if (shouldBeHigh && r.risk !== "high") problems.push(`${r.label} (${r.category}) nên 'high' nhưng là '${r.risk}' (${r.sim}%)`);
    if (!shouldBeHigh && r.risk === "high") problems.push(`${r.label} (${r.category}) độc lập nhưng bị 'high' (${r.sim}%)`);
  }
  return problems;
}

async function existingRows(packs: Pack[]): Promise<{ assignmentId: string; rows: Row[] }[]> {
  const out: { assignmentId: string; rows: Row[] }[] = [];
  for (const pack of packs) {
    const [a] = await sql`select id from assignments where code = ${pack.assignment.code}`;
    if (!a) {
      console.log(`${pack.assignment.code}: chưa được seed`);
      continue;
    }
    const items = await sql`
      select d.submission_id, d.label, d.category, d.in_consistency_set, s.status, s.verdict, s.passed, s.total
      from dataset_items d join submissions s on s.id = d.submission_id
      where s.assignment_id = ${a.id} order by d.label`;
    out.push({
      assignmentId: a.id as string,
      rows: items.map((i) => {
        const m = pack.items.find((x) => x.label === i.label);
        return {
          code: pack.assignment.code,
          label: i.label as string,
          category: i.category as Category,
          expected: m?.expectedVerdict ?? "?",
          submissionId: i.submission_id as string,
          verdict: i.verdict as string | null,
          passed: i.passed as number,
          total: i.total as number,
          tests: "",
          ok: i.verdict === m?.expectedVerdict,
          consistency: i.in_consistency_set as boolean,
          copyOf: m?.copyOf ? (pack.items.find((x) => x.file === m.copyOf)?.label ?? m.copyOf) : null,
        };
      }),
    });
  }
  return out;
}

function printTable(rows: Row[]) {
  const pad = (s: unknown, n: number) => String(s ?? "").padEnd(n);
  console.log(
    `\n${pad("Bài tập", 16)}${pad("Nhãn", 10)}${pad("Loại", 13)}${pad("Verdict", 9)}${pad("Qua", 7)}${pad("Mong đợi", 10)}${pad("Trùng lặp", 16)}${pad("Ổn định", 9)}Chép từ`,
  );
  for (const r of rows) {
    console.log(
      pad(r.code, 16) +
        pad(r.label, 10) +
        pad(r.category, 13) +
        pad(r.verdict ?? "-", 9) +
        pad(`${r.passed}/${r.total}`, 7) +
        pad(`${r.expected}${r.ok ? "" : " ✗"}`, 10) +
        pad(r.risk ? `${r.risk} ${r.sim}%` : "-", 16) +
        pad(r.consistency ? "✓" : "", 9) +
        (r.copyOf ?? ""),
    );
  }
  const mism = rows.filter((r) => !r.ok);
  console.log(`\n${rows.length} bài, ${rows.filter((r) => r.consistency).length} bài trong tập ổn định, ${mism.length} bài lệch verdict mong đợi.`);
  for (const r of mism) console.log(`  ✗ ${r.label} ${r.category}: ${r.verdict} ${r.passed}/${r.total} (mong đợi ${r.expected}) ${r.tests}`);
}

type Detail = {
  id: string;
  testCases: { id: string; input: string; expectedOutput: string; isSample: boolean; note: string | null }[];
  rubric: { id: string; key: string; name: string; description: string; maxPoints: number }[];
};

/**
 * --update-meta: cập nhật thông tin đề từ assignment.json, giữ nguyên test + rubric đang có trong DB
 * (gửi kèm id → backend cập nhật tại chỗ, không xoá/tạo lại → test_runs & điểm chuẩn còn nguyên, không chấm lại).
 */
async function updateMeta(packs: Pack[]) {
  const list = must(await api<{ id: string; code: string }[]>("GET", "/assignments", TEACHER), "GET /assignments");
  for (const pack of packs) {
    const found = list.find((a) => a.code === pack.assignment.code);
    if (!found) {
      console.log(`${pack.assignment.code}: chưa được seed — bỏ qua`);
      continue;
    }
    const d = must(await api<Detail>("GET", `/assignments/${found.id}`, TEACHER), `GET /assignments/${found.id}`);
    const { testCases: _t, rubric: _r, ...meta } = pack.assignment;
    const body = {
      ...meta,
      testCases: d.testCases.map((t) => ({ id: t.id, input: t.input, expectedOutput: t.expectedOutput, isSample: t.isSample, note: t.note })),
      rubric: d.rubric.map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description, maxPoints: r.maxPoints })),
    };
    const after = must(await api<Detail>("PUT", `/assignments/${found.id}`, TEACHER, body), `PUT /assignments/${found.id}`);
    const same =
      after.testCases.length === d.testCases.length &&
      after.testCases.every((t, i) => t.id === d.testCases[i]!.id) &&
      after.rubric.every((r, i) => r.id === d.rubric[i]?.id);
    console.log(`${pack.assignment.code}: đã cập nhật đề (${after.testCases.length} test, ${after.rubric.length} tiêu chí${same ? ", id giữ nguyên" : ", ✗ ID THAY ĐỔI"})`);
    if (!same) process.exitCode = 1;
  }
}

// ---------------------------------------------------------------- main

async function main() {
  const packs = loadPacks();
  const me = await api("GET", "/auth/me", TEACHER);
  if (me.status === 401) throw new Error(`phiên giảng viên "${TEACHER}" không hợp lệ (đặt TEACHER_SESSION)`);

  if (UPDATE_META) return updateMeta(packs);

  let results: { assignmentId: string; rows: Row[] }[];
  if (SCAN_ONLY) {
    results = await existingRows(packs);
  } else {
    if (RESET) await reset(packs);
    results = [];
    for (const pack of packs) {
      console.log(`\n== ${pack.assignment.code} (${pack.items.length} bài)`);
      results.push(await seedPack(pack));
    }
  }

  const problems: string[] = [];
  if (!SKIP_SCAN) {
    for (const res of results) {
      if (res.rows.length === 0) continue;
      await scan(res.assignmentId, res.rows[0]!.code);
    }
    const all = results.flatMap((r) => r.rows);
    await attachSimilarity(all);
    problems.push(...checkSimilarity(all));
  }

  const rows = results.flatMap((r) => r.rows);
  printTable(rows);
  if (problems.length) {
    console.log("\nCảnh báo trùng lặp:");
    for (const p of problems) console.log(`  ✗ ${p}`);
  }
  if (rows.some((r) => !r.ok) || problems.length) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(`\nLỗi: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanupSessions().catch(() => {});
    if (unmarked.size) await sql`update assignments set is_dataset = true where id = any(${[...unmarked]})`.catch(() => {});
    await sql.end();
  });
