import type { GradingPlan } from "@code-arena/shared";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createDb, type Db } from "../db/client";
import { experiments } from "../db/schema";
import { computeResumeAt, paceMs } from "../experiments/metrics";
import { runCombo, storeFailedRun, type ComboOutcome } from "../experiments/runner";

export type ExperimentParams = { experimentId: string };

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^NonRetryableError: /, "");

/** Số lần tạm dừng tối đa cho một tổ hợp (an toàn: tránh vòng lặp vô hạn nếu khoá bị chặn vĩnh viễn). */
const MAX_PAUSES_PER_COMBO = 20;

/**
 * Thực nghiệm A/B/C (đề bài mục 4).
 *
 * Thứ tự: lần lặp r → phương án p → bài s (đan xen để kết quả dở dang vẫn cân bằng giữa các phương án).
 * Mỗi lần chấm là một step `run-<plan>-<repeat>-<submissionId>` (idempotent: bỏ qua tổ hợp đã có kết quả),
 * sau đó nghỉ `pace-…` (≥ 4 s, ≈ 3.5 s / HTTP call) để không vượt ~20 request/phút của model free.
 *
 * 429: trạng thái `paused_rate_limit`, `resume_at` theo header (giới hạn ngày → 00:00 UTC + 1 phút; không rõ → 1 giờ),
 * ngủ tới đó rồi chấm lại đúng tổ hợp đó (không tính là lỗi).
 * Lỗi xác thực/cấu hình: `failed` + last_error, dừng. Lỗi khác: lưu grading_run thất bại và chấm tiếp.
 * Huỷ: mỗi step kiểm tra trạng thái `cancelled` (route huỷ cũng terminate instance).
 */
export class ExperimentWorkflow extends WorkflowEntrypoint<Env, ExperimentParams> {
  private async withDb<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const { db, client } = createDb(this.env.HYPERDRIVE.connectionString);
    try {
      return await fn(db);
    } finally {
      await client.end();
    }
  }

  /** Đổi trạng thái (không ghi đè cancelled / trạng thái kết thúc). Trả về trạng thái hiện tại sau cập nhật. */
  private setStatus(id: string, status: string, extra: Partial<typeof experiments.$inferInsert> = {}) {
    return this.withDb(async (db) => {
      const rows = await db
        .update(experiments)
        .set({ status, ...extra })
        .where(and(eq(experiments.id, id), inArray(experiments.status, ["queued", "running", "paused_rate_limit"])))
        .returning({ status: experiments.status });
      if (rows.length) return rows[0]!.status;
      const cur = await db.query.experiments.findFirst({ where: eq(experiments.id, id), columns: { status: true } });
      return cur?.status ?? "deleted";
    });
  }

  override async run(event: Readonly<WorkflowEvent<ExperimentParams>>, step: WorkflowStep) {
    const { experimentId } = event.payload;
    try {
      return await this.execute(experimentId, step);
    } catch (err) {
      const message = errMsg(err).slice(0, 1000);
      console.error(`experiment ${experimentId}: failed`, message);
      await step.do("abort", async () =>
        this.setStatus(experimentId, "failed", { lastError: message, finishedAt: new Date(), resumeAt: null }),
      );
      throw err;
    }
  }

  private async execute(experimentId: string, step: WorkflowStep) {
    const init = await step.do("init", async () =>
      this.withDb(async (db) => {
        const e = await db.query.experiments.findFirst({ where: eq(experiments.id, experimentId) });
        if (!e || e.status === "cancelled" || e.status === "done" || e.status === "failed") return null;
        await db.update(experiments).set({ status: "running" }).where(eq(experiments.id, experimentId));
        return { plans: e.plans as GradingPlan[], repeats: e.repeats, submissionIds: e.submissionIds as string[] };
      }),
    );
    if (!init) return { ok: false, reason: "not_runnable" };

    let stored = 0;
    let failed = 0;
    for (let r = 0; r < init.repeats; r++) {
      for (const plan of init.plans) {
        for (const submissionId of init.submissionIds) {
          const base = `${plan}-${r}-${submissionId}`;
          let outcome: ComboOutcome | null = null;
          for (let pause = 0; ; pause++) {
            const name = pause === 0 ? `run-${base}` : `run-${base}-retry${pause}`;
            try {
              outcome = await step.do(
                name,
                // Lỗi DB/hạ tầng: thử lại vài lần; LLM đã có retry riêng.
                { retries: { limit: 2, delay: "10 seconds", backoff: "exponential" }, timeout: "15 minutes" },
                async () => this.withDb((db) => runCombo(db, this.env, experimentId, plan, r, submissionId)),
              );
            } catch (err) {
              const error = errMsg(err);
              console.error(`experiment ${experimentId}: ${name} failed`, error);
              await step.do(`record-fail-${base}`, async () =>
                this.withDb((db) => storeFailedRun(db, experimentId, plan, r, submissionId, error)),
              );
              outcome = { kind: "stored", ok: false, llmCalls: 0, error };
            }
            if (outcome.kind !== "rate_limit" || pause >= MAX_PAUSES_PER_COMBO) break;

            // ---- Tạm dừng vì giới hạn lượt gọi
            const rl = outcome;
            const resumeAt = await step.do(`pause-${base}-${pause + 1}`, async () => {
              const at = computeResumeAt(
                Date.now(),
                { retryAfterMs: rl.retryAfterMs ?? undefined, dailyLimit: rl.dailyLimit },
                pause + 1,
              );
              const status = await this.setStatus(experimentId, "paused_rate_limit", {
                resumeAt: new Date(at),
                lastError: `Hết lượt gọi LLM: ${rl.message}`.slice(0, 1000),
              });
              return { at, status };
            });
            if (resumeAt.status !== "paused_rate_limit") return { ok: false, reason: resumeAt.status };
            await step.sleepUntil(`wait-${base}-${pause + 1}`, resumeAt.at);
            const status = await step.do(`resume-${base}-${pause + 1}`, async () =>
              this.setStatus(experimentId, "running", { resumeAt: null, lastError: null }),
            );
            if (status !== "running") return { ok: false, reason: status };
          }

          if (outcome.kind === "cancelled") return { ok: false, reason: "cancelled" };
          if (outcome.kind === "fatal") {
            const msg = outcome.message;
            await step.do(`fail-${base}`, async () =>
              this.setStatus(experimentId, "failed", { lastError: msg, finishedAt: new Date(), resumeAt: null }),
            );
            return { ok: false, reason: "fatal", error: msg };
          }
          if (outcome.kind === "rate_limit") {
            const msg = `Quá ${MAX_PAUSES_PER_COMBO} lần bị giới hạn lượt gọi liên tiếp: ${outcome.message}`;
            await step.do(`fail-${base}`, async () =>
              this.setStatus(experimentId, "failed", { lastError: msg, finishedAt: new Date(), resumeAt: null }),
            );
            return { ok: false, reason: "rate_limit" };
          }
          if (outcome.kind === "stored") {
            stored++;
            if (!outcome.ok) failed++;
            if (outcome.llmCalls > 0) await step.sleep(`pace-${base}`, paceMs(outcome.llmCalls));
          }
        }
      }
    }

    const final = await step.do("finish", async () =>
      this.withDb(async (db) => {
        const rows = await db
          .update(experiments)
          .set({ status: "done", finishedAt: sql`now()`, resumeAt: null })
          .where(and(eq(experiments.id, experimentId), inArray(experiments.status, ["queued", "running", "paused_rate_limit"])))
          .returning({ status: experiments.status });
        return rows[0]?.status ?? "unchanged";
      }),
    );
    return { ok: final === "done", stored, failed };
  }
}
