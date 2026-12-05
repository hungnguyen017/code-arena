/**
 * Load the experiment dataset (apps/api/experiments/dataset) into the running system.
 *
 *   npx esbuild apps/api/scripts/seed-dataset.ts --bundle --platform=node --format=esm \
 *     --outfile=/tmp/seed-dataset.mjs --log-level=warning && node /tmp/seed-dataset.mjs [options]
 *
 * Options:
 *   --reset            delete EXP-* assignments (cascade: submissions, results, GROUND-TRUTH SCORES) + fake students, then reload
 *   --force            allow --reset even if ground-truth scores exist (ground_truth_scores); hand-entered scores will be lost
 *   --only CODE        process a single assignment (e.g. EXP-CPP-PRIMES); combine with --reset to reload just that one
 *   --scan-only        only trigger the similarity scan (Group 1.1) for EXP-* assignments, then print the summary table
 *   --skip-scan        skip the similarity scan step
 *   --update-meta      only update assignment info (title, statement, languages, signature, reference solution, limits) of already
 *                      seeded assignments via PUT /api/assignments/:id; keeps tests (sent with id) + rubric (id), so no deletion of
 *                      test_runs / ground-truth scores, no regrading, no scan
 *   --dir PATH         dataset directory (default <cwd>/apps/api/experiments/dataset)
 * Environment variables: API_URL (http://localhost:8787), DATABASE_URL, TEACHER_SESSION (tk_tw_check).
 *
 * Assignments are in "write a function" mode: assignment.json has a `signature`, tests = JSON array of arguments / return value,
 * submissions contain only the function (the backend attaches the driver when grading). The statement only describes the problem + constraints (no code);
 * `languages` = [one language]; every submission for the assignment uses that language.
 *
 * Does NOT call the LLM and does NOT create ground-truth scores; the teacher grades by hand in the Experiments UI.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import postgres from "postgres";

// ---------------------------------------------------------------- configuration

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

// ---------------------------------------------------------------- data on disk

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
/** Sent verbatim to POST /api/assignments (assignmentInputSchema), including `signature` (write-a-function mode). */
type AssignmentJson = { code: string; title: string; languages: ("python" | "cpp")[]; signature: Signature; [k: string]: unknown };
type Pack = { dir: string; assignment: AssignmentJson; items: (ManifestItem & { source: string })[] };

function loadPacks(): Pack[] {
  if (!existsSync(DIR)) throw new Error(`dataset directory not found: ${DIR}`);
  const packs: Pack[] = [];
  for (const name of readdirSync(DIR).sort()) {
    const aPath = join(DIR, name, "assignment.json");
    if (!existsSync(aPath)) continue;
    const assignment = JSON.parse(readFileSync(aPath, "utf8")) as AssignmentJson;
    if (ONLY && assignment.code !== ONLY) continue;
    if (!assignment.signature?.functionName) throw new Error(`${aPath}: missing "signature" (assignment must be in write-a-function mode)`);
    if (assignment.languages?.length !== 1) throw new Error(`${aPath}: "languages" must contain exactly one language (dataset submissions share a language)`);
    const manifest = JSON.parse(readFileSync(join(DIR, name, "manifest.json"), "utf8")) as { submissions: ManifestItem[] };
    const items = manifest.submissions.map((m) => ({ ...m, source: readFileSync(join(DIR, name, "submissions", m.file), "utf8") }));
    packs.push({ dir: name, assignment, items });
  }
  if (packs.length === 0) throw new Error(ONLY ? `assignment ${ONLY} not found in ${DIR}` : `directory ${DIR} contains no assignments`);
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
        /* keep as text */
      }
      // dev server reloading → temporary 5xx
      if (res.status >= 502 && attempt < 20) {
        await sleep(1000);
        continue;
      }
      return { status: res.status, data };
    } catch (err) {
      if (attempt >= 20) throw new Error(`cannot connect to ${API}: ${String(err)}`);
      await sleep(1000);
    }
  }
}

function must<T>(r: { status: number; data: T }, what: string, ok = [200, 201, 202]): T {
  if (!ok.includes(r.status)) throw new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 500)}`);
  return r.data;
}

// ---------------------------------------------------------------- steps

const emailOf = (label: string) => `${label.toLowerCase().replace(/^exp\s+/, "exp-").replace(/\s+/g, "-")}@${EMAIL_DOMAIN}`;

async function reset(packs: Pack[]) {
  const codes = packs.map((p) => p.assignment.code);
  const [gt] = await sql`
    select count(*)::int as n from ground_truth_scores g
    join submissions s on s.id = g.submission_id
    join assignments a on a.id = s.assignment_id
    where a.code = any(${codes})`;
  if (gt!.n > 0 && !FORCE) {
    throw new Error(`${gt!.n} hand-entered ground-truth scores already exist for ${codes.join(", ")}; --reset would delete them all. Add --force if you are sure.`);
  }
  const del = await sql`delete from assignments where code = any(${codes}) returning code`;
  const emails = packs.flatMap((p) => p.items.map((i) => emailOf(i.label)));
  const users = await sql`
    delete from users u where u.email = any(${emails})
      and not exists (select 1 from submissions s where s.student_id = u.id)
    returning email`;
  console.log(`reset: deleted ${del.length} assignments (${del.map((r) => r.code).join(", ") || "—"}), ${users.length} fake students`);
}

async function ensureAssignment(pack: Pack): Promise<{ id: string; created: boolean }> {
  const list = must(await api<{ id: string; code: string }[]>("GET", "/assignments", TEACHER), "GET /assignments");
  const found = list.find((a) => a.code === pack.assignment.code);
  if (found) {
    console.log(`${pack.assignment.code}: already exists (${found.id}); reusing it. To update the statement/tests, run --reset --only ${pack.assignment.code}`);
    return { id: found.id, created: false };
  }
  const created = must(await api<{ id: string }>("POST", "/assignments", TEACHER, pack.assignment), `POST /assignments ${pack.assignment.code}`);
  const sig = pack.assignment.signature;
  console.log(`${pack.assignment.code}: created ${created.id} — ${sig.functionName}(${sig.params.map((p) => `${p.name}: ${p.type}`).join(", ")}) -> ${sig.returnType}`);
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
/** Assignment temporarily opened (is_dataset = false) so fake students can submit; always re-marked when finished. */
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
    if (Date.now() - t0 > JUDGE_TIMEOUT_MS) throw new Error(`submission ${submissionId} not judged after ${JUDGE_TIMEOUT_MS / 60000} minutes`);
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
    // A judged submission with exactly this source already exists (previous seed run): reuse it, no sandbox quota spent.
    // Submissions in 'error' state (sandbox failure) are resubmitted.
    const [existing] = await sql`
      select id from submissions
      where assignment_id = ${assignmentId} and student_id = ${userId} and source_code = ${item.source}
        and status = 'judged'
      order by created_at desc limit 1`;
    let submissionId: string;
    if (existing) {
      submissionId = existing.id as string;
    } else {
      // Dataset assignments are hidden from students: open temporarily so fake students can submit, re-mark after judging.
      unmarked.add(assignmentId);
      await sql`update assignments set is_dataset = false where id = ${assignmentId}`;
      const token = await createSession(userId);
      const r = await api<{ id: string }>("POST", `/assignments/${assignmentId}/submissions`, token, {
        language: pack.assignment.languages[0],
        sourceCode: item.source,
      });
      submissionId = must(r, `submit ${item.label}`).id;
      process.stdout.write(`  ${item.label} submitted ${submissionId} … `);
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
    // Old submissions by the same fake student (source changed) no longer belong to the dataset.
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
    console.log(`${code}: scan endpoint not available (/experiments/dataset/:id/scan → 404); re-run with --scan-only later.`);
    return false;
  }
  must(r, `scan ${code}`);
  process.stdout.write(`${code}: scanning for similarity … `);
  const t0 = Date.now();
  for (;;) {
    await sleep(3000);
    // One scan per language (sharing batch_id): wait for all scans of this run to finish.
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
      console.log("timed out");
      return false;
    }
  }
}

type DatasetItem = { submissionId: string; similarity: { maxSimilarity: number; riskLevel: string } | null };

async function attachSimilarity(rows: Row[]) {
  const r = await api<{ items: DatasetItem[] }>("GET", "/experiments/dataset", TEACHER);
  if (r.status !== 200) {
    console.log(`GET /experiments/dataset → ${r.status}; skipping similarity column`);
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

/** Plagiarized and original submissions must be 'high'; other independent submissions must not be 'high'. */
function checkSimilarity(rows: Row[]): string[] {
  const problems: string[] = [];
  const sources = new Set(rows.filter((r) => r.copyOf).map((r) => `${r.code}/${r.copyOf}`));
  for (const r of rows) {
    if (r.risk === undefined) continue;
    const shouldBeHigh = r.category === "plagiarized" || sources.has(`${r.code}/${r.label}`);
    if (shouldBeHigh && r.risk !== "high") problems.push(`${r.label} (${r.category}) should be 'high' but is '${r.risk}' (${r.sim}%)`);
    if (!shouldBeHigh && r.risk === "high") problems.push(`${r.label} (${r.category}) is independent but got 'high' (${r.sim}%)`);
  }
  return problems;
}

async function existingRows(packs: Pack[]): Promise<{ assignmentId: string; rows: Row[] }[]> {
  const out: { assignmentId: string; rows: Row[] }[] = [];
  for (const pack of packs) {
    const [a] = await sql`select id from assignments where code = ${pack.assignment.code}`;
    if (!a) {
      console.log(`${pack.assignment.code}: not seeded yet`);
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
    `\n${pad("Assignment", 16)}${pad("Label", 10)}${pad("Category", 13)}${pad("Verdict", 9)}${pad("Passed", 7)}${pad("Expected", 10)}${pad("Similarity", 16)}${pad("Stable", 9)}Copy of`,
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
  console.log(`\n${rows.length} submissions, ${rows.filter((r) => r.consistency).length} in the consistency set, ${mism.length} with verdict differing from expected.`);
  for (const r of mism) console.log(`  ✗ ${r.label} ${r.category}: ${r.verdict} ${r.passed}/${r.total} (expected ${r.expected}) ${r.tests}`);
}

type Detail = {
  id: string;
  testCases: { id: string; input: string; expectedOutput: string; isSample: boolean; note: string | null }[];
  rubric: { id: string; key: string; name: string; description: string; maxPoints: number }[];
};

/**
 * --update-meta: update assignment info from assignment.json, keeping the tests + rubric currently in the DB
 * (sent with id → backend updates in place, no delete/recreate → test_runs & ground-truth scores stay intact, no regrading).
 */
async function updateMeta(packs: Pack[]) {
  const list = must(await api<{ id: string; code: string }[]>("GET", "/assignments", TEACHER), "GET /assignments");
  for (const pack of packs) {
    const found = list.find((a) => a.code === pack.assignment.code);
    if (!found) {
      console.log(`${pack.assignment.code}: not seeded yet, skipping`);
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
    console.log(`${pack.assignment.code}: updated assignment info (${after.testCases.length} tests, ${after.rubric.length} criteria${same ? ", ids unchanged" : ", ✗ IDS CHANGED"})`);
    if (!same) process.exitCode = 1;
  }
}

// ---------------------------------------------------------------- main

async function main() {
  const packs = loadPacks();
  const me = await api("GET", "/auth/me", TEACHER);
  if (me.status === 401) throw new Error(`teacher session "${TEACHER}" is invalid (set TEACHER_SESSION)`);

  if (UPDATE_META) return updateMeta(packs);

  let results: { assignmentId: string; rows: Row[] }[];
  if (SCAN_ONLY) {
    results = await existingRows(packs);
  } else {
    if (RESET) await reset(packs);
    results = [];
    for (const pack of packs) {
      console.log(`\n== ${pack.assignment.code} (${pack.items.length} submissions)`);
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
    console.log("\nSimilarity warnings:");
    for (const p of problems) console.log(`  ✗ ${p}`);
  }
  if (rows.some((r) => !r.ok) || problems.length) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(`\nError: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanupSessions().catch(() => {});
    if (unmarked.size) await sql`update assignments set is_dataset = true where id = any(${[...unmarked]})`.catch(() => {});
    await sql.end();
  });
