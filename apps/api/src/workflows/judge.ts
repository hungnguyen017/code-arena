import { overallVerdict, type LineRange } from "@code-arena/shared";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { createDb } from "../db/client";
import { computeStudentMetrics } from "../metrics";
import { createRepositories, type Repositories } from "../repositories";
import { createServices, type Services } from "../services";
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
  /** Each step opens its own connection: repositories + services bound to it. */
  private async withDb<T>(fn: (repos: Repositories, services: Services) => Promise<T>): Promise<T> {
    const { db, client } = createDb(this.env.HYPERDRIVE.connectionString);
    try {
      return await fn(createRepositories(db), createServices(db, this.env));
    } finally {
      await client.end();
    }
  }

  override async run(event: Readonly<WorkflowEvent<JudgeParams>>, step: WorkflowStep) {
    const { submissionId } = event.payload;

    const found = await step.do("mark-running", async () => this.withDb((repos) => repos.submissions.markRunning(submissionId)));
    if (!found) return { ok: false, reason: "submission_not_found" };

    let summary: { verdict: string | null; passed: number; total: number };
    try {
      summary = await step.do(
        "run-tests",
        { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }, timeout: "5 minutes" },
        async () => this.withDb((repos, services) => this.runTests(repos, services, submissionId)),
      );
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).replace(/^NonRetryableError: /, "");
      console.error(`judge ${submissionId}: run-tests failed`, message);
      await step.do("mark-error", async () =>
        this.withDb(async (repos) => {
          await repos.submissions.markError(submissionId, message.slice(0, 1000));
          return true;
        }),
      );
      return { ok: false, reason: "run_tests_failed" };
    }

    // Code metrics do not affect the grading result: on failure, log and skip.
    const metricsOk = await step.do("metrics", { retries: { limit: 1, delay: "2 seconds" } }, async () => {
      try {
        return await this.withDb((repos) => this.saveMetrics(repos, submissionId));
      } catch (err) {
        console.warn(`judge ${submissionId}: metrics skipped`, err instanceof Error ? err.message : String(err));
        return false;
      }
    });

    return { ok: true, ...summary, metrics: metricsOk };
  }

  private async runTests(repos: Repositories, services: Services, submissionId: string) {
    const sub = await repos.submissions.findById(submissionId);
    if (!sub) throw new NonRetryableError("submission not found");
    const assignment = await repos.assignments.findById(sub.assignmentId);
    if (!assignment) throw new NonRetryableError("assignment not found");
    const signature = parseSignature(assignment.signature);
    if (!signature) throw new NonRetryableError(LEGACY_ASSIGNMENT_MESSAGE);
    const tests = (await repos.assignments.listTestCases(assignment.id)).map((t) => ({
      id: t.id,
      input: t.input,
      expectedOutput: t.expectedOutput,
    }));
    if (tests.length === 0) throw new NonRetryableError("assignment has no test cases");

    const cfg = await services.settings.get("sandbox");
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

    await repos.submissions.saveJudgeResult(
      submissionId,
      result.tests.map((t) => ({
        testCaseId: t.testId,
        verdict: t.verdict,
        timeMs: t.timeMs,
        memoryKb: t.memoryKb,
        stdoutExcerpt: excerpt(t.stdout),
        stderrExcerpt: excerpt(t.stderr),
      })),
      { verdict, passed, total, compileError: result.compileError },
    );

    return { verdict, passed, total };
  }

  private async saveMetrics(repos: Repositories, submissionId: string): Promise<boolean> {
    const sub = await repos.submissions.findById(submissionId);
    if (!sub) return false;
    const m = computeStudentMetrics(sub.language, sub.sourceCode, sub.editableRanges as LineRange[] | null);
    await repos.submissions.upsertCodeMetrics(submissionId, {
      loc: m.loc,
      sloc: m.sloc,
      commentLines: m.commentLines,
      maxNestingDepth: m.maxNestingDepth,
      functionCount: m.functionCount,
      longestFunctionLines: m.longestFunctionLines,
      styleIssues: m.styleIssues,
    });
    return true;
  }
}
