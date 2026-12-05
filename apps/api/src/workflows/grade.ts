import { lockedOnly, PLAN_BY_PROMPT, templateFor, type Language, type SimilarityScanRequest, type StarterCode } from "@code-arena/shared";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { gradeSubmission, type GradeResult } from "../ai";
import { createDb, type Db } from "../db/client";
import { createRepositories, type Repositories } from "../repositories";
import { parseSignature } from "../sandbox/function";
import { createServices, type Services } from "../services";
import { GradingContextError } from "../services/grading";
import { createSimilarityClient, SimilarityError } from "../similarity";

export type GradeParams = { assignmentId: string };

/** Cap on poll attempts so an instance's total step count stays within Workflows limits. */
const MAX_POLLS = 300;

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^NonRetryableError: /, "");

/**
 * Grade a whole assignment:
 *  start → scan-create-<lang>* → (sleep + scan-poll-<lang>-N*)* → grade-<submissionId>* → finish.
 * Group 1.1 takes one language per scan: each language's submissions are scanned separately (sharing a batch_id).
 * A failed/timed-out duplicate scan (Group 1.1) does not block grading: the AI grades without duplicate data.
 * Each step opens/closes its own DB connection, is idempotent and returns only small JSON.
 */
export class GradeAssignmentWorkflow extends WorkflowEntrypoint<Env, GradeParams> {
  /** Each step opens its own connection: repositories + services bound to it (db is only for the similarity client's mock). */
  private async withDb<T>(fn: (repos: Repositories, services: Services, db: Db) => Promise<T>): Promise<T> {
    const { db, client } = createDb(this.env.HYPERDRIVE.connectionString);
    try {
      return await fn(createRepositories(db), createServices(db, this.env), db);
    } finally {
      await client.end();
    }
  }

  private setStatus(assignmentId: string, status: "grading" | "graded") {
    return this.withDb(async (repos) => {
      await repos.assignments.setGradingStatus(assignmentId, status);
      return status;
    });
  }

  override async run(event: Readonly<WorkflowEvent<GradeParams>>, step: WorkflowStep) {
    const { assignmentId } = event.payload;
    try {
      return await this.grade(assignmentId, step);
    } catch (err) {
      // Unexpected error (DB…): don't leave the assignment stuck in 'grading' — the teacher can re-trigger grading.
      console.error(`grade ${assignmentId}: failed`, errMsg(err));
      await step.do("abort", async () => this.setStatus(assignmentId, "graded"));
      throw err;
    }
  }

  private async grade(assignmentId: string, step: WorkflowStep) {
    const start = await step.do("start", async () =>
      this.withDb(async (repos, services) => {
        if (!(await repos.assignments.exists(assignmentId))) return null;
        await repos.assignments.setGradingStatus(assignmentId, "grading");
        const judged = (await repos.submissions.latestPerStudent(assignmentId)).filter((s) => s.status === "judged");
        const ids = judged.map((s) => s.id);
        // The Group 1.1 API takes one language per scan -> group submissions by language (C++ submissions are only compared with C++).
        const groups = new Map<Language, string[]>();
        for (const s of judged) groups.set(s.language, [...(groups.get(s.language) ?? []), s.id]);
        const sim = await services.settings.get("similarity");
        return {
          submissionIds: ids,
          // Scans of this run share a batch_id (generated in a step -> stable when the workflow replays).
          batchId: crypto.randomUUID(),
          groups: [...groups.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([language, submissionIds]) => ({ language, submissionIds })),
          pollIntervalSec: sim.pollIntervalSec,
          timeoutMin: sim.timeoutMin,
        };
      }),
    );
    if (!start) return { ok: false, reason: "assignment_not_found" };
    if (start.submissionIds.length === 0) {
      await step.do("finish", async () => this.setStatus(assignmentId, "graded"));
      return { ok: true, graded: 0, total: 0 };
    }

    // ---------- Group 1.1: one scan per language ----------
    const { batchId } = start;
    const pending: { language: Language; scanId: string }[] = [];
    for (const g of start.groups) {
      let scan: { scanId: string | null; ok: boolean; error?: string };
      try {
        scan = await step.do(
          `scan-create-${g.language}`,
          { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }, timeout: "2 minutes" },
          async () => this.withDb((repos, services, db) => this.createScan(repos, services, db, assignmentId, batchId, g.language, g.submissionIds)),
        );
      } catch (err) {
        const error = errMsg(err);
        console.warn(`grade ${assignmentId}: scan-create-${g.language} failed`, error);
        scan = await step.do(`scan-create-failed-${g.language}`, async () =>
          this.withDb(async (repos) => {
            const scanId = await repos.similarity.insertFailedScan({ assignmentId, batchId, language: g.language }, { error });
            return { scanId, ok: false, error };
          }),
        );
      }
      if (scan.ok && scan.scanId) pending.push({ language: g.language, scanId: scan.scanId });
    }

    // Poll all scans still 'processing' in parallel (each round: wait, then query each scan).
    const final = new Map<string, string>(pending.map((p) => [p.scanId, "processing"]));
    if (pending.length) {
      const timeoutSec = start.timeoutMin * 60;
      const interval = Math.max(start.pollIntervalSec, Math.ceil((timeoutSec * pending.length) / MAX_POLLS));
      const maxPolls = Math.max(1, Math.ceil(timeoutSec / interval));
      for (let i = 1; i <= maxPolls && pending.some((p) => final.get(p.scanId) === "processing"); i++) {
        await step.sleep(`scan-wait-${i}`, `${interval} seconds`);
        for (const p of pending) {
          if (final.get(p.scanId) !== "processing") continue;
          try {
            final.set(
              p.scanId,
              await step.do(
                `scan-poll-${p.language}-${i}`,
                { retries: { limit: 2, delay: "2 seconds" }, timeout: "1 minute" },
                async () => this.withDb((repos, services, db) => this.pollScan(repos, services, db, assignmentId, p.scanId)),
              ),
            );
          } catch (err) {
            // Transient error (network/5xx…): retry in the next poll round.
            console.warn(`grade ${assignmentId}: scan-poll-${p.language}-${i} failed`, errMsg(err));
          }
        }
      }
      for (const p of pending) {
        if (final.get(p.scanId) !== "processing") continue;
        await step.do(`scan-timeout-${p.language}`, async () =>
          this.withDb(async (repos) => {
            await repos.similarity.finishScan(p.scanId, "timeout");
            return true;
          }),
        );
      }
    }
    const doneLanguages = pending.filter((p) => final.get(p.scanId) === "done").map((p) => p.language);
    const similarity = doneLanguages.length > 0;


    // ---------- AI grades each submission ----------
    // A submission's duplicate result = the 'done' scan in the same batch and language (none -> graded without duplicate data).
    const simBatch = similarity ? batchId : null;
    let graded = 0;
    for (const submissionId of start.submissionIds) {
      try {
        const r = await step.do(
          `grade-${submissionId}`,
          { retries: { limit: 2, delay: "10 seconds", backoff: "exponential" }, timeout: "10 minutes" },
          async () => this.gradeOne(submissionId, simBatch),
        );
        if (r.graded) graded++;
      } catch (err) {
        console.error(`grade ${assignmentId}: submission ${submissionId} failed`, errMsg(err));
      }
    }

    await step.do("finish", async () => this.setStatus(assignmentId, "graded"));
    return { ok: true, graded, total: start.submissionIds.length, similarity, doneLanguages };
  }

  private async createScan(
    repos: Repositories,
    services: Services,
    db: Db,
    assignmentId: string,
    batchId: string,
    language: Language,
    submissionIds: string[],
  ) {
    const assignment = await repos.assignments.findById(assignmentId);
    if (!assignment) throw new NonRetryableError("assignment not found");
    // Idempotent when the step re-runs after the DB was written.
    const existing = await repos.similarity.findScanInBatch(batchId, language);
    if (existing) return { scanId: existing.id, ok: existing.status !== "failed" };
    const subs = await repos.submissions.findByIds(submissionIds);
    const signature = parseSignature(assignment.signature);
    const starter = (assignment.starterCode as StarterCode | null)?.[language];
    const req: SimilarityScanRequest = {
      assignment_id: assignment.id,
      language,
      // Starter code the student received (Group 1.1 ignores matches with it).
      template_code: starter ? lockedOnly(starter) : signature ? templateFor(signature, language) : "",
      submissions: subs.map((s) => ({ submission_id: s.id, student_id: s.studentId, source_code: s.sourceCode })),
    };
    const cfg = await services.settings.get("similarity");
    try {
      const client = createSimilarityClient(cfg, { db, appUrl: this.env.APP_URL });
      const accepted = await client.createScan(req);
      const scanId = await repos.similarity.insertProcessingScan({ assignmentId, batchId, language, externalScanId: accepted.scan_id });
      return { scanId, ok: true };
    } catch (err) {
      if (err instanceof SimilarityError && err.kind === "config") {
        // Misconfiguration: retrying is pointless -> record it and continue grading without duplicate data.
        const scanId = await repos.similarity.insertFailedScan({ assignmentId, batchId, language }, { error: `config: ${err.message}` });
        return { scanId, ok: false, error: err.message };
      }
      throw err;
    }
  }

  /** Returns 'processing' | 'done' | 'failed'. When done: stores similarity_results in the same step. */
  private async pollScan(repos: Repositories, services: Services, db: Db, assignmentId: string, scanId: string): Promise<string> {
    const scan = await repos.similarity.findScan(scanId);
    if (!scan?.externalScanId) throw new NonRetryableError("scan not found");
    if (scan.status === "done" || scan.status === "failed") return scan.status;
    const cfg = await services.settings.get("similarity");
    const client = createSimilarityClient(cfg, { db, appUrl: this.env.APP_URL });
    const res = await client.getScan(scan.externalScanId);
    if (res.status === "done") {
      await services.similarity.saveDoneScan({ id: scanId, assignmentId }, res);
      return "done";
    }
    if (res.status === "failed") {
      await repos.similarity.finishScan(scanId, "failed", res);
      return "failed";
    }
    return "processing";
  }

  private async gradeOne(submissionId: string, batchId: string | null) {
    return this.withDb(async (_repos, services) => {
      const llm = await services.settings.get("llm");
      const plagiarism = await services.settings.get("plagiarism");
      const promptVersion = llm.defaultPromptVersion;
      const meta = { plan: PLAN_BY_PROMPT[promptVersion], promptVersion, model: llm.gradingModel };

      let ctx;
      try {
        ctx = await services.grading.buildContext(submissionId, plagiarism, { batchId });
      } catch (err) {
        if (err instanceof GradingContextError) return { graded: false, error: err.message };
        throw err;
      }

      let result: GradeResult;
      const missing = [!llm.apiKey && "apiKey", !llm.gradingModel && "gradingModel"].filter(Boolean);
      if (missing.length) {
        result = {
          output: null,
          attempts: 0,
          selfCheckLog: [],
          promptTokens: 0,
          completionTokens: 0,
          latencyMs: 0,
          error: `LLM chưa cấu hình: thiếu ${missing.join(", ")} (Settings → LLM)`,
          selfCheckFailed: false,
        };
      } else {
        result = await gradeSubmission(ctx, {
          plan: meta.plan,
          promptVersion,
          llm: { baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.gradingModel, temperature: llm.temperature },
          maxRetries: llm.maxSelfCheckRetries,
        });
      }

      const saved = await services.grading.record(submissionId, meta, result, ctx.flagged);
      return {
        graded: saved.graded,
        runId: saved.runId,
        reviewStatus: saved.reviewStatus,
        flagged: ctx.flagged,
        error: result.error ? result.error.slice(0, 300) : null,
      };
    });
  }
}
