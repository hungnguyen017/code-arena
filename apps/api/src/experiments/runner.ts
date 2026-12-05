import type { GradingPlan } from "@code-arena/shared";
import { eq } from "drizzle-orm";
import { gradeSubmission, type GradeResult } from "../ai";
import type { Db } from "../db/client";
import { experimentRuns, experiments, gradingRuns, submissions } from "../db/schema";
import { buildGradingContext, GradingContextError } from "../grading/context";
import { getSettings } from "../lib/settings";
import { comboExists, PROMPT_BY_PLAN } from "./data";

export type ComboOutcome =
  | { kind: "cancelled" }
  /** A result already exists (step re-run) or the submission no longer exists. */
  | { kind: "skipped"; reason: "exists" | "missing" }
  | { kind: "stored"; ok: boolean; llmCalls: number; error: string | null }
  | { kind: "rate_limit"; retryAfterMs: number | null; dailyLimit: boolean; message: string }
  /** Auth / config error: stop the whole experiment. */
  | { kind: "fatal"; message: string };

const clip = (s: string, n = 1000) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * Grade one combination (plan, repeat, submission) of an experiment and store experiment_runs + grading_runs.
 * Never writes the grades table. Idempotent: skipped if the combination already has a result.
 * 429 / auth error / config error: store NOTHING and return so the workflow can pause or stop.
 */
export async function runCombo(
  db: Db,
  env: Env,
  experimentId: string,
  plan: GradingPlan,
  repeatIndex: number,
  submissionId: string,
): Promise<ComboOutcome> {
  const exp = await db.query.experiments.findFirst({
    where: eq(experiments.id, experimentId),
    columns: { status: true, model: true },
  });
  if (!exp || exp.status === "cancelled") return { kind: "cancelled" };
  if (await comboExists(db, experimentId, plan, repeatIndex, submissionId)) return { kind: "skipped", reason: "exists" };

  const llm = await getSettings(db, env, "llm");
  const plagiarism = await getSettings(db, env, "plagiarism");
  if (!llm.apiKey || !llm.baseUrl || !exp.model)
    return { kind: "fatal", message: "LLM chưa cấu hình (Settings → LLM: base URL / API key / model)." };

  let ctx;
  try {
    ctx = await buildGradingContext(db, submissionId, { plagiarism }, "latest");
  } catch (err) {
    if (err instanceof GradingContextError) return { kind: "skipped", reason: "missing" };
    throw err;
  }

  const promptVersion = PROMPT_BY_PLAN[plan];
  const result: GradeResult = await gradeSubmission(ctx, {
    plan,
    promptVersion,
    llm: { baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: exp.model, temperature: llm.temperature },
    maxRetries: llm.maxSelfCheckRetries,
  });

  if (result.errorKind === "rate_limit")
    return {
      kind: "rate_limit",
      retryAfterMs: result.retryAfterMs ?? null,
      dailyLimit: result.dailyLimit === true,
      message: clip(result.error ?? "rate limited", 500),
    };
  if (result.errorKind === "auth" || result.errorKind === "config")
    return { kind: "fatal", message: clip(result.error ?? result.errorKind) };

  // Re-check before writing (the experiment may have just been cancelled/deleted while waiting for the LLM).
  const still = await db.query.experiments.findFirst({ where: eq(experiments.id, experimentId), columns: { status: true } });
  if (!still || still.status === "cancelled") return { kind: "cancelled" };

  const log: unknown[] = [...result.selfCheckLog];
  if (result.error) log.push({ error: result.error, ...(result.errorKind ? { kind: result.errorKind } : {}) });
  await db.transaction(async (tx) => {
    const [er] = await tx
      .insert(experimentRuns)
      .values({ experimentId, plan, promptVersion, repeatIndex })
      .returning({ id: experimentRuns.id });
    await tx.insert(gradingRuns).values({
      submissionId,
      plan,
      promptVersion,
      model: exp.model,
      attempts: result.attempts,
      selfCheckLog: log,
      // Store the AI output verbatim (including the plagiarism_flag the AI set itself) to measure each plan's real behavior.
      output: result.output,
      totalScore: result.output?.total_score ?? null,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      latencyMs: result.latencyMs,
      experimentRunId: er!.id,
    });
  });
  return {
    kind: "stored",
    ok: result.output !== null,
    llmCalls: result.llmCalls ?? 1,
    error: result.error ? clip(result.error, 300) : null,
  };
}

/**
 * Record a failed grading when the grading step itself fails with an infrastructure error (DB…) after all retries,
 * so the number of gradings matches the plan. Skipped if the combination already has a result or the submission is gone.
 */
export async function storeFailedRun(
  db: Db,
  experimentId: string,
  plan: GradingPlan,
  repeatIndex: number,
  submissionId: string,
  message: string,
): Promise<boolean> {
  const exp = await db.query.experiments.findFirst({ where: eq(experiments.id, experimentId), columns: { model: true } });
  if (!exp) return false;
  if (await comboExists(db, experimentId, plan, repeatIndex, submissionId)) return false;
  const sub = await db.query.submissions.findFirst({ where: eq(submissions.id, submissionId), columns: { id: true } });
  if (!sub) return false;
  const promptVersion = PROMPT_BY_PLAN[plan];
  await db.transaction(async (tx) => {
    const [er] = await tx
      .insert(experimentRuns)
      .values({ experimentId, plan, promptVersion, repeatIndex })
      .returning({ id: experimentRuns.id });
    await tx.insert(gradingRuns).values({
      submissionId,
      plan,
      promptVersion,
      model: exp.model,
      attempts: 0,
      selfCheckLog: [{ error: clip(message), kind: "other" }],
      output: null,
      totalScore: null,
      experimentRunId: er!.id,
    });
  });
  return true;
}
