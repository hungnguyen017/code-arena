import type { GradingPlan } from "@code-arena/shared";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { and, eq, inArray, sql } from "drizzle-orm";
import { createDb, type Db } from "../db/client";
import { experiments } from "../db/schema";
import { computeResumeAt, paceMs } from "../experiments/metrics";
import { runCombo, storeFailedRun, type ComboOutcome } from "../experiments/runner";

export type ExperimentParams = { experimentId: string };

const errMsg = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^NonRetryableError: /, "");

/** Max number of pauses per combination (safety: avoids an infinite loop if the key stays blocked forever). */
const MAX_PAUSES_PER_COMBO = 20;

/**
 * A/B/C experiment (spec section 4).
 *
 * Order: repeat r -> plan p -> submission s (interleaved so partial results stay balanced across plans).
 * Each grading is a step `run-<plan>-<repeat>-<submissionId>` (idempotent: combinations that already have a result are skipped),
 * followed by a `pace-…` sleep (>= 4 s, ~3.5 s per HTTP call) to stay under the free model's ~20 requests/minute.
 *
 * 429: status `paused_rate_limit`, `resume_at` from the headers (daily limit -> 00:00 UTC + 1 minute; unknown -> 1 hour),
 * sleep until then and re-grade the same combination (not counted as an error).
 * Auth/config error: `failed` + last_error, stop. Other errors: store a failed grading_run and continue.
 * Cancel: every step checks for status `cancelled` (the cancel route also terminates the instance).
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

  /** Change status (never overwrites cancelled / terminal states). Returns the current status after the update. */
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
                // DB/infrastructure error: retry a few times; the LLM already has its own retry.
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

            // ---- Pause because of rate limit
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
