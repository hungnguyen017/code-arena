import { overallVerdict } from "@code-arena/shared";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { asc, eq } from "drizzle-orm";
import { createDb, type Db } from "../db/client";
import { assignments, codeMetrics, submissions, testCases, testRuns } from "../db/schema";
import { getSettings } from "../lib/settings";
import { computeMetrics } from "../metrics";
import {
  createSandboxRunner,
  LEGACY_ASSIGNMENT_MESSAGE,
  parseSignature,
  runFunctionTests,
  SandboxError,
  type RunTestsResult,
} from "../sandbox";

export type JudgeParams = { submissionId: string };

/** Max length of stdout/stderr stored in test_runs. */
export const EXCERPT_LIMIT = 2000;

export const excerpt = (s: string) => (s.length > EXCERPT_LIMIT ? `${s.slice(0, EXCERPT_LIMIT)}\n…[truncated]` : s);


/**
 * Grade a submission ("write a function" style: the driver calls the student's function with each test): run all tests in the sandbox, store test_runs + summary, then compute code metrics.
 * Each step opens/closes its own DB connection and is idempotent (re-running does not duplicate data).
 */
export class JudgeSubmissionWorkflow extends WorkflowEntrypoint<Env, JudgeParams> {
  private async withDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const { db, client } = createDb(this.env.HYPERDRIVE.connectionString);
    try {
      return await fn(db);
    } finally {
      await client.end();
    }
  }

  override async run(event: Readonly<WorkflowEvent<JudgeParams>>, step: WorkflowStep) {
    const { submissionId } = event.payload;

    const found = await step.do("mark-running", async () =>
      this.withDb(async (db) => {
        const rows = await db
          .update(submissions)
          .set({ status: "running", errorMessage: null })
          .where(eq(submissions.id, submissionId))
          .returning({ id: submissions.id });
        return rows.length > 0;
      }),
    );
    if (!found) return { ok: false, reason: "submission_not_found" };

    let summary: { verdict: string | null; passed: number; total: number };
    try {
      summary = await step.do(
        "run-tests",
        { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }, timeout: "5 minutes" },
        async () => this.withDb((db) => this.runTests(db, submissionId)),
      );
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).replace(/^NonRetryableError: /, "");
      console.error(`judge ${submissionId}: run-tests failed`, message);
      await step.do("mark-error", async () =>
        this.withDb(async (db) => {
          await db
            .update(submissions)
            .set({ status: "error", errorMessage: message.slice(0, 1000) })
            .where(eq(submissions.id, submissionId));
          return true;
        }),
      );
      return { ok: false, reason: "run_tests_failed" };
    }

    // Code metrics do not affect the grading result: on failure, log and skip.
    const metricsOk = await step.do("metrics", { retries: { limit: 1, delay: "2 seconds" } }, async () => {
      try {
        return await this.withDb((db) => this.saveMetrics(db, submissionId));
      } catch (err) {
        console.warn(`judge ${submissionId}: metrics skipped`, err instanceof Error ? err.message : String(err));
        return false;
      }
    });

    return { ok: true, ...summary, metrics: metricsOk };
  }

  private async runTests(db: Db, submissionId: string) {
    const sub = await db.query.submissions.findFirst({ where: eq(submissions.id, submissionId) });
    if (!sub) throw new NonRetryableError("submission not found");
    const assignment = await db.query.assignments.findFirst({ where: eq(assignments.id, sub.assignmentId) });
    if (!assignment) throw new NonRetryableError("assignment not found");
    const signature = parseSignature(assignment.signature);
    if (!signature) throw new NonRetryableError(LEGACY_ASSIGNMENT_MESSAGE);
    const tests = await db
      .select({ id: testCases.id, input: testCases.input, expectedOutput: testCases.expectedOutput })
      .from(testCases)
      .where(eq(testCases.assignmentId, assignment.id))
      .orderBy(asc(testCases.ord));
    if (tests.length === 0) throw new NonRetryableError("assignment has no test cases");

    const cfg = await getSettings(db, this.env, "sandbox");
    let result: RunTestsResult;
    try {
      const runner = createSandboxRunner(cfg);
      // Code sent to the sandbox = student code + function-calling driver; sourceCode stored in the DB remains the original.
      result = await runFunctionTests(runner, sub.language, signature, sub.sourceCode, tests, {
        timeLimitMs: assignment.timeLimitMs,
        memoryLimitMb: assignment.memoryLimitMb,
      });
    } catch (err) {
      if (err instanceof SandboxError && (err.kind === "config" || err.kind === "bad_request")) {
        throw new NonRetryableError(`sandbox ${err.kind}: ${err.message}`);
      }
      throw err;
    }

    const verdict = overallVerdict(result.tests.map((t) => t.verdict));
    const passed = result.tests.filter((t) => t.verdict === "AC").length;
    const total = tests.length;

    await db.transaction(async (tx) => {
      await tx.delete(testRuns).where(eq(testRuns.submissionId, submissionId));
      if (result.tests.length > 0) {
        await tx.insert(testRuns).values(
          result.tests.map((t) => ({
            submissionId,
            testCaseId: t.testId,
            verdict: t.verdict,
            timeMs: t.timeMs,
            memoryKb: t.memoryKb,
            stdoutExcerpt: excerpt(t.stdout),
            stderrExcerpt: excerpt(t.stderr),
          })),
        );
      }
      await tx
        .update(submissions)
        .set({
          status: "judged",
          verdict,
          passed,
          total,
          compileError: result.compileError,
          errorMessage: null,
          judgedAt: new Date(),
        })
        .where(eq(submissions.id, submissionId));
    });

    return { verdict, passed, total };
  }

  private async saveMetrics(db: Db, submissionId: string): Promise<boolean> {
    const sub = await db.query.submissions.findFirst({
      where: eq(submissions.id, submissionId),
      columns: { language: true, sourceCode: true },
    });
    if (!sub) return false;
    const m = computeMetrics(sub.language, sub.sourceCode);
    const values = {
      loc: m.loc,
      sloc: m.sloc,
      commentLines: m.commentLines,
      maxNestingDepth: m.maxNestingDepth,
      functionCount: m.functionCount,
      longestFunctionLines: m.longestFunctionLines,
      styleIssues: m.styleIssues,
    };
    await db
      .insert(codeMetrics)
      .values({ submissionId, ...values })
      .onConflictDoUpdate({ target: codeMetrics.submissionId, set: values });
    return true;
  }
}
