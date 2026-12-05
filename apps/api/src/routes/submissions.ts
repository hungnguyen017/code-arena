import {
  runInputSchema,
  runResultSchema,
  submissionDetailSchema,
  submissionListItemSchema,
  submitInputSchema,
  type CodeMetrics,
  type RunResult,
  type SubmissionDetail,
  type SubmissionListItem,
  type TestRunView,
} from "@code-arena/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { requireUser } from "../auth/session";
import { assignments, codeMetrics, submissions, testCases, testRuns, users } from "../db/schema";
import { gradeViewForViewer } from "../grading/gradeView";
import { loadRubric } from "../grading/queries";
import { getSettings } from "../lib/settings";
import { createSandboxRunner, LEGACY_ASSIGNMENT_MESSAGE, parseSignature, runFunctionTests, SandboxError } from "../sandbox";
import type { AppEnv } from "../types";
import { z } from "zod";
import { jsonBody, returns } from "../lib/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (s: string) => UUID_RE.test(s);

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export const submissionRoutes = new Hono<AppEnv>();

submissionRoutes.use("/assignments/:id/submissions", requireUser);
submissionRoutes.use("/assignments/:id/run", requireUser);
submissionRoutes.use("/submissions/*", requireUser);

/** Submit: saves the submission, then starts the grading workflow. */
submissionRoutes.post("/assignments/:id/submissions", returns(z.object({ id: z.string() }), { status: 201, summary: "Submit" }), jsonBody(submitInputSchema), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const body = c.req.valid("json");

  const db = c.var.db;
  const user = c.var.user!;
  const assignment = await db.query.assignments.findFirst({
    where: eq(assignments.id, id),
    columns: { id: true, languages: true, deadlineAt: true, isDataset: true },
  });
  // Assignment belongs to an experiment dataset: students cannot see or submit.
  if (!assignment || (assignment.isDataset && user.role !== "teacher")) return c.json({ error: "not_found" }, 404);
  if (!assignment.languages.includes(body.language)) {
    return c.json({ error: "language_not_allowed", allowed: assignment.languages }, 400);
  }
  // Teachers can always submit (to check the model solution).
  if (user.role !== "teacher" && assignment.deadlineAt && assignment.deadlineAt.getTime() < Date.now()) {
    return c.json({ error: "deadline_passed" }, 403);
  }

  const [sub] = await db
    .insert(submissions)
    .values({
      assignmentId: assignment.id,
      studentId: user.id,
      language: body.language,
      sourceCode: body.sourceCode,
      status: "queued",
    })
    .returning({ id: submissions.id });

  try {
    await c.env.JUDGE_WORKFLOW.create({ id: sub!.id, params: { submissionId: sub!.id } });
  } catch (err) {
    console.error("cannot start judge workflow", err);
    await db
      .update(submissions)
      .set({ status: "error", errorMessage: `không khởi động được workflow chấm: ${String(err)}`.slice(0, 1000) })
      .where(eq(submissions.id, sub!.id));
  }
  return c.json({ id: sub!.id }, 201);
});

/** Dry run with sample tests; saves nothing. stdout = function return value (normalized), stderr = student prints / errors. */
submissionRoutes.post("/assignments/:id/run", returns(runResultSchema, { summary: "Dry run with sample tests" }), jsonBody(runInputSchema), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const body = c.req.valid("json");

  const db = c.var.db;
  const assignment = await db.query.assignments.findFirst({ where: eq(assignments.id, id) });
  if (!assignment || (assignment.isDataset && c.var.user!.role !== "teacher")) return c.json({ error: "not_found" }, 404);
  if (!assignment.languages.includes(body.language)) {
    return c.json({ error: "language_not_allowed", allowed: assignment.languages }, 400);
  }
  const samples = await db
    .select()
    .from(testCases)
    .where(and(eq(testCases.assignmentId, id), eq(testCases.isSample, true)))
    .orderBy(asc(testCases.ord));
  if (samples.length === 0) return c.json({ error: "no_sample_tests" }, 400);
  const signature = parseSignature(assignment.signature);
  if (!signature) return c.json({ error: "legacy_assignment", message: LEGACY_ASSIGNMENT_MESSAGE }, 400);

  try {
    const runner = createSandboxRunner(await getSettings(db, c.env, "sandbox"));
    const res = await runFunctionTests(
      runner,
      body.language,
      signature,
      body.sourceCode,
      samples.map((t) => ({ id: t.id, input: t.input, expectedOutput: t.expectedOutput })),
      { timeLimitMs: assignment.timeLimitMs, memoryLimitMb: assignment.memoryLimitMb },
    );
    const byId = new Map(res.tests.map((r) => [r.testId, r]));
    const tests: TestRunView[] = samples.map((t) => {
      const r = byId.get(t.id);
      return {
        testCaseId: t.id,
        ord: t.ord,
        isSample: true,
        verdict: r?.verdict ?? "RE",
        timeMs: r?.timeMs ?? null,
        memoryKb: r?.memoryKb ?? null,
        input: t.input,
        expectedOutput: t.expectedOutput,
        stdout: r?.stdout ?? "",
        stderr: r?.stderr ?? "",
      };
    });
    return c.json<RunResult>({ compileError: res.compileError, tests });
  } catch (err) {
    if (err instanceof SandboxError) return c.json({ error: "sandbox_error", message: err.message }, 502);
    throw err;
  }
});

/** Submission detail: owner or teacher. Students only see I/O of sample tests. */
submissionRoutes.get("/submissions/:id", returns(submissionDetailSchema, { summary: "Submission detail" }), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const db = c.var.db;
  const user = c.var.user!;
  const isTeacher = user.role === "teacher";

  const [row] = await db
    .select({ sub: submissions, student: { id: users.id, name: users.name, email: users.email } })
    .from(submissions)
    .innerJoin(users, eq(users.id, submissions.studentId))
    .where(eq(submissions.id, id))
    .limit(1);
  if (!row || (!isTeacher && row.sub.studentId !== user.id)) return c.json({ error: "not_found" }, 404);
  const { sub, student } = row;

  const runs = await db
    .select({ run: testRuns, tc: testCases })
    .from(testRuns)
    .innerJoin(testCases, eq(testCases.id, testRuns.testCaseId))
    .where(eq(testRuns.submissionId, id))
    .orderBy(asc(testCases.ord));

  const tests: TestRunView[] = runs.map(({ run, tc }) => {
    const view: TestRunView = {
      testCaseId: tc.id,
      ord: tc.ord,
      isSample: tc.isSample,
      verdict: run.verdict,
      timeMs: run.timeMs,
      memoryKb: run.memoryKb,
    };
    if (isTeacher || tc.isSample) {
      view.input = tc.input;
      view.expectedOutput = tc.expectedOutput;
      view.stdout = run.stdoutExcerpt ?? "";
      view.stderr = run.stderrExcerpt ?? "";
    }
    return view;
  });

  const m = await db.query.codeMetrics.findFirst({ where: eq(codeMetrics.submissionId, id) });
  const metrics: CodeMetrics | null = m
    ? {
        loc: m.loc,
        sloc: m.sloc,
        commentLines: m.commentLines,
        maxNestingDepth: m.maxNestingDepth,
        functionCount: m.functionCount,
        longestFunctionLines: m.longestFunctionLines,
        styleIssues: (m.styleIssues as CodeMetrics["styleIssues"]) ?? [],
      }
    : null;

  return c.json<SubmissionDetail>({
    grade: await gradeViewForViewer(db, id, await loadRubric(db, sub.assignmentId), isTeacher),
    id: sub.id,
    assignmentId: sub.assignmentId,
    student,
    language: sub.language,
    sourceCode: sub.sourceCode,
    status: sub.status,
    verdict: sub.verdict,
    passed: sub.passed,
    total: sub.total,
    compileError: sub.compileError,
    errorMessage: sub.errorMessage,
    tests,
    metrics,
    createdAt: sub.createdAt.toISOString(),
    judgedAt: iso(sub.judgedAt),
  });
});

/** Submission list: teachers see all, students only their own. Newest first. */
submissionRoutes.get("/assignments/:id/submissions", returns(z.array(submissionListItemSchema), { summary: "List submissions" }), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const db = c.var.db;
  const user = c.var.user!;

  const assignment = await db.query.assignments.findFirst({
    where: eq(assignments.id, id),
    columns: { id: true, isDataset: true },
  });
  if (!assignment || (assignment.isDataset && user.role !== "teacher")) return c.json({ error: "not_found" }, 404);

  const where =
    user.role === "teacher"
      ? eq(submissions.assignmentId, id)
      : and(eq(submissions.assignmentId, id), eq(submissions.studentId, user.id));
  const rows = await db
    .select({
      id: submissions.id,
      studentId: submissions.studentId,
      language: submissions.language,
      status: submissions.status,
      verdict: submissions.verdict,
      passed: submissions.passed,
      total: submissions.total,
      createdAt: submissions.createdAt,
      student: { id: users.id, name: users.name, email: users.email },
    })
    .from(submissions)
    .innerJoin(users, eq(users.id, submissions.studentId))
    .where(where)
    .orderBy(desc(submissions.createdAt), desc(submissions.id));

  // List is sorted newest first, so the first time a student appears is that student's latest submission.
  const seen = new Set<string>();
  const items: SubmissionListItem[] = rows.map((r) => {
    const isLatest = !seen.has(r.studentId);
    seen.add(r.studentId);
    return {
      id: r.id,
      student: r.student,
      language: r.language,
      status: r.status,
      verdict: r.verdict,
      passed: r.passed,
      total: r.total,
      createdAt: r.createdAt.toISOString(),
      isLatest,
    };
  });
  return c.json(items);
});
