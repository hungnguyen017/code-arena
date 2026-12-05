import type {
  ExperimentRunRow,
  ExperimentStatus,
  ExperimentSummary,
  GradingOutput,
  GradingPlan,
  VivaQuestion,
} from "@code-arena/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { experimentRuns, experiments, gradingRuns } from "../db/schema";
import { loadDataset, type DatasetItemFull } from "./dataset";
import { finalSelfCheckErrors, runError, type MetricRun, type StoredLogEntry } from "./metrics";

export type ExperimentRow = typeof experiments.$inferSelect;

export const ACTIVE_STATUSES: ExperimentStatus[] = ["queued", "running", "paused_rate_limit"];

export const PROMPT_BY_PLAN = { A: "v1", B: "v2", C: "v3" } as const;

/** Number of stored / failed (output null) gradings per experiment. */
export async function runCounts(db: Db, ids: string[]) {
  const out = new Map<string, { done: number; failed: number }>();
  if (!ids.length) return out;
  const rows = await db
    .select({
      id: experimentRuns.experimentId,
      done: sql<number>`count(*)::int`,
      failed: sql<number>`(count(*) filter (where ${gradingRuns.output} is null))::int`,
    })
    .from(experimentRuns)
    .innerJoin(gradingRuns, eq(gradingRuns.experimentRunId, experimentRuns.id))
    .where(inArray(experimentRuns.experimentId, ids))
    .groupBy(experimentRuns.experimentId);
  for (const r of rows) out.set(r.id!, { done: Number(r.done), failed: Number(r.failed) });
  return out;
}

export function toSummary(e: ExperimentRow, counts: { done: number; failed: number } | undefined): ExperimentSummary {
  return {
    id: e.id,
    name: e.name,
    kind: e.kind as ExperimentSummary["kind"],
    plans: e.plans as GradingPlan[],
    repeats: e.repeats,
    model: e.model,
    status: e.status as ExperimentStatus,
    plannedRuns: e.plannedRuns,
    completedRuns: counts?.done ?? 0,
    failedRuns: counts?.failed ?? 0,
    resumeAt: e.resumeAt?.toISOString() ?? null,
    lastError: e.lastError,
    createdAt: e.createdAt.toISOString(),
    finishedAt: e.finishedAt?.toISOString() ?? null,
  };
}

export async function loadSummary(db: Db, id: string): Promise<ExperimentSummary | null> {
  const e = await db.query.experiments.findFirst({ where: eq(experiments.id, id) });
  if (!e) return null;
  return toSummary(e, (await runCounts(db, [id])).get(id));
}

/** A stored grading joined with dataset information. */
export type LoadedRun = {
  row: ExperimentRunRow;
  metric: MetricRun;
  promptTokens: number | null;
  completionTokens: number | null;
  log: StoredLogEntry[];
  item: DatasetItemFull | null;
  assignmentCode: string | null;
};

export async function loadRuns(db: Db, env: Env, e: ExperimentRow): Promise<LoadedRun[]> {
  const rows = await db
    .select({
      gradingRunId: gradingRuns.id,
      submissionId: gradingRuns.submissionId,
      plan: experimentRuns.plan,
      repeatIndex: experimentRuns.repeatIndex,
      output: gradingRuns.output,
      totalScore: gradingRuns.totalScore,
      attempts: gradingRuns.attempts,
      selfCheckLog: gradingRuns.selfCheckLog,
      latencyMs: gradingRuns.latencyMs,
      promptTokens: gradingRuns.promptTokens,
      completionTokens: gradingRuns.completionTokens,
    })
    .from(experimentRuns)
    .innerJoin(gradingRuns, eq(gradingRuns.experimentRunId, experimentRuns.id))
    .where(eq(experimentRuns.experimentId, e.id))
    .orderBy(asc(experimentRuns.repeatIndex), asc(experimentRuns.plan), asc(experimentRuns.startedAt));

  const subIds = [...new Set([...(e.submissionIds as string[]), ...rows.map((r) => r.submissionId)])];
  const dataset = await loadDataset(db, env, { submissionIds: subIds });
  const items = new Map(dataset.items.map((it) => [it.submissionId, it]));

  const out: LoadedRun[] = rows.map((r) => {
    const item = items.get(r.submissionId) ?? null;
    const output = r.output as GradingOutput | null;
    const log = (Array.isArray(r.selfCheckLog) ? r.selfCheckLog : []) as StoredLogEntry[];
    const criteria = output ? Object.fromEntries(output.criteria.map((c) => [c.key, c.score])) : null;
    const totalScore = output ? (r.totalScore ?? output.total_score) : null;
    const row: ExperimentRunRow = {
      gradingRunId: r.gradingRunId,
      submissionId: r.submissionId,
      label: item?.label ?? r.submissionId.slice(0, 8),
      category: item?.category ?? null,
      plan: r.plan,
      repeatIndex: r.repeatIndex,
      totalScore,
      groundTruthTotal: item?.groundTruthTotal ?? null,
      criteria,
      attempts: r.attempts,
      selfCheckErrors: finalSelfCheckErrors(log),
      error: runError(log),
      latencyMs: r.latencyMs,
    };
    const metric: MetricRun = {
      plan: r.plan,
      submissionId: r.submissionId,
      repeatIndex: r.repeatIndex,
      category: item?.category ?? null,
      totalScore,
      criteria,
      groundTruth: item?.groundTruth ?? null,
      groundTruthTotal: item?.groundTruthTotal ?? null,
      attempts: r.attempts,
      selfCheckLog: log,
      latencyMs: r.latencyMs,
      promptTokens: r.promptTokens,
      completionTokens: r.completionTokens,
      flagged: item?.flagged ?? false,
      matchedLines: item?.matchedLines ?? [],
      vivaQuestions: (output?.viva_questions as VivaQuestion[] | undefined) ?? null,
    };
    return {
      row,
      metric,
      promptTokens: r.promptTokens,
      completionTokens: r.completionTokens,
      log,
      item,
      assignmentCode: item?.assignmentCode ?? null,
    };
  });
  const planOrder = (e.plans as GradingPlan[]).reduce<Record<string, number>>((m, p, i) => ({ ...m, [p]: i }), {});
  out.sort(
    (a, b) =>
      a.row.repeatIndex - b.row.repeatIndex ||
      (planOrder[a.row.plan] ?? 9) - (planOrder[b.row.plan] ?? 9) ||
      a.row.label.localeCompare(b.row.label, undefined, { numeric: true }),
  );
  return out;
}

/** Is there already a grading for the combination (experiment, plan, repeat, submission)? */
export async function comboExists(db: Db, experimentId: string, plan: GradingPlan, repeatIndex: number, submissionId: string) {
  const [row] = await db
    .select({ id: gradingRuns.id })
    .from(experimentRuns)
    .innerJoin(gradingRuns, eq(gradingRuns.experimentRunId, experimentRuns.id))
    .where(
      and(
        eq(experimentRuns.experimentId, experimentId),
        eq(experimentRuns.plan, plan),
        eq(experimentRuns.repeatIndex, repeatIndex),
        eq(gradingRuns.submissionId, submissionId),
      ),
    )
    .limit(1);
  return !!row;
}
