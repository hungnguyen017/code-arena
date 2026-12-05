import { PLAN_BY_PROMPT, type SimilarityScanRequest } from "@code-arena/shared";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { NonRetryableError } from "cloudflare:workflows";
import { and, eq, inArray, sql } from "drizzle-orm";
import { gradeSubmission, type GradeResult } from "../ai";
import { createDb, type Db } from "../db/client";
import { assignments, datasetItems, similarityScans, submissions } from "../db/schema";
import { buildGradingContext, GradingContextError } from "../grading/context";
import { recordGrading, saveSimilarityResults } from "../grading/persist";
import { latestJudgedSubmissions } from "../grading/queries";
import { getSettings } from "../lib/settings";
import { createSimilarityClient, SimilarityError } from "../similarity";

export type GradeParams = {
  assignmentId: string;
  /**
   * Chỉ quét Nhóm 1.1 (dùng cho bộ dữ liệu thực nghiệm): không chấm AI, không ghi grades,
   * không đổi grading_status của bài tập.
   */
  scanOnly?: boolean;
};

/** Giới hạn số lần poll để tổng số step của một instance không vượt giới hạn Workflows. */
const MAX_POLLS = 300;

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^NonRetryableError: /, "");

/**
 * Chấm cả bài tập:
 *  start → scan-create → (sleep + scan-poll-N)* → grade-<submissionId>* → finish.
 * Quét trùng lặp (Nhóm 1.1) lỗi/hết giờ không chặn việc chấm: AI chấm không có dữ liệu trùng lặp.
 * Mỗi step tự mở/đóng kết nối DB, idempotent và chỉ trả JSON nhỏ.
 */
export class GradeAssignmentWorkflow extends WorkflowEntrypoint<Env, GradeParams> {
  private async withDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const { db, client } = createDb(this.env.HYPERDRIVE.connectionString);
    try {
      return await fn(db);
    } finally {
      await client.end();
    }
  }

  private setStatus(assignmentId: string, status: "grading" | "graded") {
    return this.withDb(async (db) => {
      await db.update(assignments).set({ gradingStatus: status }).where(eq(assignments.id, assignmentId));
      return status;
    });
  }

  override async run(event: Readonly<WorkflowEvent<GradeParams>>, step: WorkflowStep) {
    const { assignmentId } = event.payload;
    const scanOnly = event.payload.scanOnly === true;
    try {
      return await this.grade(assignmentId, step, scanOnly);
    } catch (err) {
      if (scanOnly) throw err;
      // Lỗi không mong đợi (DB…): không để bài tập kẹt ở 'grading' — GV có thể bấm chấm lại.
      console.error(`grade ${assignmentId}: failed`, errMsg(err));
      await step.do("abort", async () => this.setStatus(assignmentId, "graded"));
      throw err;
    }
  }

  private async grade(assignmentId: string, step: WorkflowStep, scanOnly: boolean) {
    const start = await step.do("start", async () =>
      this.withDb(async (db) => {
        const a = await db.query.assignments.findFirst({ where: eq(assignments.id, assignmentId), columns: { id: true } });
        if (!a) return null;
        if (!scanOnly) await db.update(assignments).set({ gradingStatus: "grading" }).where(eq(assignments.id, assignmentId));
        const subs = await latestJudgedSubmissions(db, assignmentId);
        if (scanOnly) {
          // Bộ dữ liệu: quét cả các bài trong dataset_items (có thể không phải bài mới nhất của SV giả lập).
          const items = await db
            .select({ id: submissions.id })
            .from(datasetItems)
            .innerJoin(submissions, eq(submissions.id, datasetItems.submissionId))
            .where(and(eq(submissions.assignmentId, assignmentId), eq(submissions.status, "judged")));
          const ids = [...new Set([...subs.map((s) => s.id), ...items.map((s) => s.id)])];
          const sim = await getSettings(db, this.env, "similarity");
          return { submissionIds: ids, pollIntervalSec: sim.pollIntervalSec, timeoutMin: sim.timeoutMin };
        }
        const sim = await getSettings(db, this.env, "similarity");
        return { submissionIds: subs.map((s) => s.id), pollIntervalSec: sim.pollIntervalSec, timeoutMin: sim.timeoutMin };
      }),
    );
    if (!start) return { ok: false, reason: "assignment_not_found" };
    if (start.submissionIds.length === 0) {
      if (scanOnly) return { ok: true, scanOnly: true, similarity: false, total: 0 };
      await step.do("finish", async () => this.setStatus(assignmentId, "graded"));
      return { ok: true, graded: 0, total: 0 };
    }

    // ---------- Nhóm 1.1 ----------
    let scan: { scanId: string | null; ok: boolean; error?: string };
    try {
      scan = await step.do(
        "scan-create",
        { retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }, timeout: "2 minutes" },
        async () => this.withDb((db) => this.createScan(db, assignmentId, start.submissionIds)),
      );
    } catch (err) {
      const error = errMsg(err);
      console.warn(`grade ${assignmentId}: scan-create failed`, error);
      scan = await step.do("scan-create-failed", async () =>
        this.withDb(async (db) => {
          const [row] = await db
            .insert(similarityScans)
            .values({ assignmentId, status: "failed", completedAt: sql`now()`, raw: { error } })
            .returning({ id: similarityScans.id });
          return { scanId: row!.id, ok: false, error };
        }),
      );
    }

    let similarityScanId: string | null = null;
    if (scan.ok && scan.scanId) {
      const scanId = scan.scanId;
      const timeoutSec = start.timeoutMin * 60;
      const interval = Math.max(start.pollIntervalSec, Math.ceil(timeoutSec / MAX_POLLS));
      const maxPolls = Math.max(1, Math.ceil(timeoutSec / interval));
      let final: string = "processing";
      for (let i = 1; i <= maxPolls && final === "processing"; i++) {
        await step.sleep(`scan-wait-${i}`, `${interval} seconds`);
        try {
          final = await step.do(
            `scan-poll-${i}`,
            { retries: { limit: 2, delay: "2 seconds" }, timeout: "1 minute" },
            async () => this.withDb((db) => this.pollScan(db, assignmentId, scanId)),
          );
        } catch (err) {
          // Lỗi tạm thời (mạng/5xx…): thử lại ở lượt poll sau.
          console.warn(`grade ${assignmentId}: scan-poll-${i} failed`, errMsg(err));
        }
      }
      if (final === "done") similarityScanId = scanId;
      else if (final === "processing") {
        await step.do("scan-timeout", async () =>
          this.withDb(async (db) => {
            await db
              .update(similarityScans)
              .set({ status: "timeout", completedAt: sql`now()` })
              .where(eq(similarityScans.id, scanId));
            return true;
          }),
        );
      }
    }

    if (scanOnly) return { ok: true, scanOnly: true, similarity: similarityScanId !== null, total: start.submissionIds.length };

    // ---------- AI chấm từng bài ----------
    let graded = 0;
    for (const submissionId of start.submissionIds) {
      try {
        const r = await step.do(
          `grade-${submissionId}`,
          { retries: { limit: 2, delay: "10 seconds", backoff: "exponential" }, timeout: "10 minutes" },
          async () => this.gradeOne(submissionId, similarityScanId),
        );
        if (r.graded) graded++;
      } catch (err) {
        console.error(`grade ${assignmentId}: submission ${submissionId} failed`, errMsg(err));
      }
    }

    await step.do("finish", async () => this.setStatus(assignmentId, "graded"));
    return { ok: true, graded, total: start.submissionIds.length, similarity: similarityScanId !== null };
  }

  private async createScan(db: Db, assignmentId: string, submissionIds: string[]) {
    const assignment = await db.query.assignments.findFirst({ where: eq(assignments.id, assignmentId) });
    if (!assignment) throw new NonRetryableError("assignment not found");
    const subs = await db
      .select({ id: submissions.id, studentId: submissions.studentId, sourceCode: submissions.sourceCode })
      .from(submissions)
      .where(inArray(submissions.id, submissionIds));
    const req: SimilarityScanRequest = {
      assignment_id: assignment.id,
      language: assignment.language,
      template_code: assignment.templateCode ?? "",
      submissions: subs.map((s) => ({ submission_id: s.id, student_id: s.studentId, source_code: s.sourceCode })),
    };
    const cfg = await getSettings(db, this.env, "similarity");
    try {
      const client = createSimilarityClient(cfg, { db, appUrl: this.env.APP_URL });
      const accepted = await client.createScan(req);
      const [row] = await db
        .insert(similarityScans)
        .values({ assignmentId, externalScanId: accepted.scan_id, status: "processing" })
        .returning({ id: similarityScans.id });
      return { scanId: row!.id, ok: true };
    } catch (err) {
      if (err instanceof SimilarityError && err.kind === "config") {
        // Cấu hình sai: thử lại vô ích → ghi nhận và chấm tiếp không có dữ liệu trùng lặp.
        const [row] = await db
          .insert(similarityScans)
          .values({ assignmentId, status: "failed", completedAt: sql`now()`, raw: { error: `config: ${err.message}` } })
          .returning({ id: similarityScans.id });
        return { scanId: row!.id, ok: false, error: err.message };
      }
      throw err;
    }
  }

  /** Trả 'processing' | 'done' | 'failed'. Khi done: lưu similarity_results trong cùng step. */
  private async pollScan(db: Db, assignmentId: string, scanId: string): Promise<string> {
    const scan = await db.query.similarityScans.findFirst({ where: eq(similarityScans.id, scanId) });
    if (!scan?.externalScanId) throw new NonRetryableError("scan not found");
    if (scan.status === "done" || scan.status === "failed") return scan.status;
    const cfg = await getSettings(db, this.env, "similarity");
    const client = createSimilarityClient(cfg, { db, appUrl: this.env.APP_URL });
    const res = await client.getScan(scan.externalScanId);
    if (res.status === "done") {
      await saveSimilarityResults(db, { id: scanId, assignmentId }, res);
      return "done";
    }
    if (res.status === "failed") {
      await db
        .update(similarityScans)
        .set({ status: "failed", completedAt: sql`now()`, raw: res })
        .where(eq(similarityScans.id, scanId));
      return "failed";
    }
    return "processing";
  }

  private async gradeOne(submissionId: string, scanId: string | null) {
    return this.withDb(async (db) => {
      const llm = await getSettings(db, this.env, "llm");
      const plagiarism = await getSettings(db, this.env, "plagiarism");
      const promptVersion = llm.defaultPromptVersion;
      const meta = { plan: PLAN_BY_PROMPT[promptVersion], promptVersion, model: llm.gradingModel };

      let ctx;
      try {
        ctx = await buildGradingContext(db, submissionId, { plagiarism }, { scanId });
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

      const saved = await recordGrading(db, submissionId, meta, result, ctx.flagged);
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
