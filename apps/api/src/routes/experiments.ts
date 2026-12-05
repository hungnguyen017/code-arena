import {
  datasetItemPatchSchema,
  datasetItemSchema,
  datasetSchema,
  experimentDetailSchema,
  experimentInputSchema,
  experimentSummarySchema,
  groundTruthInputSchema,
  type ExperimentDetail,
  type ExperimentSummary,
  type GradingPlan,
} from "@code-arena/shared";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { requireTeacher } from "../auth/session";
import { assignments, datasetItems, experimentRuns, experiments, gradingRuns, groundTruthScores } from "../db/schema";
import { ACTIVE_STATUSES, loadRuns, loadSummary, runCounts, toSummary } from "../experiments/data";
import { loadDataset, publicDataset, publicItem } from "../experiments/dataset";
import { computeMetrics, countLeaks, toCsv } from "../experiments/metrics";
import { getSettings } from "../lib/settings";
import type { AppEnv } from "../types";
import { z } from "zod";
import { instanceIdSchema, jsonBody, okSchema, returns, returnsRaw } from "../lib/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (s: string) => UUID_RE.test(s);
const instanceId = (experimentId: string) => `exp-${experimentId}`;

/** A/B/C experiments (assignment spec section 4): dataset, ground-truth scores, experiment runs, metrics. Teachers only. */
export const experimentRoutes = new Hono<AppEnv>();

experimentRoutes.use("*", requireTeacher);

// ---------------------------------------------------------------- Dataset

experimentRoutes.get("/dataset", returns(datasetSchema, { summary: "Experiment dataset" }), async (c) => {
  return c.json(publicDataset(await loadDataset(c.var.db, c.env)));
});

experimentRoutes.put("/dataset/items/:submissionId/ground-truth", returns(datasetItemSchema, { summary: "Save ground-truth score of one submission" }), jsonBody(groundTruthInputSchema), async (c) => {
  const submissionId = c.req.param("submissionId");
  if (!isUuid(submissionId)) return c.json({ error: "not_found" }, 404);
  const body = c.req.valid("json");
  const db = c.var.db;

  const ds = await loadDataset(db, c.env, { submissionIds: [submissionId] });
  const item = ds.items[0];
  if (!item) return c.json({ error: "not_found" }, 404);
  const rubric = ds.rubricByAssignment.get(item.assignmentId) ?? [];
  const scores = body.scores;
  const keys = new Set(rubric.map((r) => r.key));
  const missing = [...keys].filter((k) => !(k in scores));
  const extra = Object.keys(scores).filter((k) => !keys.has(k));
  if (missing.length || extra.length) return c.json({ error: "invalid_criteria", missing, extra }, 400);
  const outOfRange = rubric.filter((r) => scores[r.key]! < 0 || scores[r.key]! > r.maxPoints + 1e-9);
  if (outOfRange.length)
    return c.json(
      { error: "score_out_of_range", criteria: outOfRange.map((r) => ({ key: r.key, maxPoints: r.maxPoints, score: scores[r.key] })) },
      400,
    );

  await db
    .insert(groundTruthScores)
    .values(rubric.map((r) => ({ submissionId, criterionId: r.id, points: scores[r.key]! })))
    .onConflictDoUpdate({
      target: [groundTruthScores.submissionId, groundTruthScores.criterionId],
      set: { points: sql`excluded.points` },
    });
  const updated = (await loadDataset(db, c.env, { submissionIds: [submissionId] })).items[0]!;
  return c.json(publicItem(updated));
});

experimentRoutes.patch("/dataset/items/:submissionId", returns(datasetItemSchema, { summary: "Edit label / stable set of one submission" }), jsonBody(datasetItemPatchSchema), async (c) => {
  const submissionId = c.req.param("submissionId");
  if (!isUuid(submissionId)) return c.json({ error: "not_found" }, 404);
  const body = c.req.valid("json");
  const db = c.var.db;
  const set: Partial<typeof datasetItems.$inferInsert> = {};
  if (body.category !== undefined) set.category = body.category;
  if (body.inConsistencySet !== undefined) set.inConsistencySet = body.inConsistencySet;
  if (Object.keys(set).length) {
    const rows = await db
      .update(datasetItems)
      .set(set)
      .where(eq(datasetItems.submissionId, submissionId))
      .returning({ id: datasetItems.submissionId });
    if (!rows.length) return c.json({ error: "not_found" }, 404);
  }
  const item = (await loadDataset(db, c.env, { submissionIds: [submissionId] })).items[0];
  if (!item) return c.json({ error: "not_found" }, 404);
  return c.json(publicItem(item));
});

/** Group 1.1 similarity scan for an assignment in the dataset (no AI grading, does not write grades). */
experimentRoutes.post("/dataset/:assignmentId/scan", returns(instanceIdSchema, { status: 202, summary: "Run similarity scan for a dataset assignment" }), async (c) => {
  const assignmentId = c.req.param("assignmentId");
  if (!isUuid(assignmentId)) return c.json({ error: "not_found" }, 404);
  const a = await c.var.db.query.assignments.findFirst({
    where: eq(assignments.id, assignmentId),
    columns: { id: true, isDataset: true },
  });
  if (!a) return c.json({ error: "not_found" }, 404);
  if (!a.isDataset) return c.json({ error: "not_dataset_assignment" }, 400);
  const id = `scan-${assignmentId}-${Date.now()}`;
  try {
    await c.env.GRADE_WORKFLOW.create({ id, params: { assignmentId, scanOnly: true } });
  } catch (err) {
    return c.json({ error: "start_failed", message: String(err) }, 500);
  }
  return c.json({ instanceId: id }, 202);
});

// ---------------------------------------------------------------- Experiments

experimentRoutes.get("/", returns(z.array(experimentSummarySchema), { summary: "List experiments" }), async (c) => {
  const db = c.var.db;
  const rows = await db.select().from(experiments).orderBy(desc(experiments.createdAt));
  const counts = await runCounts(
    db,
    rows.map((r) => r.id),
  );
  return c.json<ExperimentSummary[]>(rows.map((e) => toSummary(e, counts.get(e.id))));
});

experimentRoutes.post("/", returns(experimentSummarySchema, { status: 201, summary: "Create and run experiment" }), jsonBody(experimentInputSchema), async (c) => {
  const body = c.req.valid("json");
  const input = body;
  const db = c.var.db;

  // One experiment at a time (shares the LLM rate limit).
  const [active] = await db
    .select({ id: experiments.id })
    .from(experiments)
    .where(inArray(experiments.status, ACTIVE_STATUSES))
    .limit(1);
  if (active) return c.json({ error: "experiment_running", experimentId: active.id }, 409);

  const ds = await loadDataset(db, c.env);
  let items = ds.items;
  if (input.submissionIds?.length) {
    const wanted = new Set(input.submissionIds);
    const unknown = [...wanted].filter((id) => !items.some((it) => it.submissionId === id));
    if (unknown.length) return c.json({ error: "unknown_submissions", submissionIds: unknown }, 400);
    items = items.filter((it) => wanted.has(it.submissionId));
    if (input.kind === "accuracy") {
      const noGt = items.filter((it) => !it.groundTruth).map((it) => it.submissionId);
      if (noGt.length) return c.json({ error: "missing_ground_truth", submissionIds: noGt }, 400);
    }
  } else {
    items = input.kind === "accuracy" ? items.filter((it) => it.groundTruth) : items.filter((it) => it.inConsistencySet);
  }
  if (!items.length) return c.json({ error: "no_items" }, 400);

  const llm = await getSettings(db, c.env, "llm");
  const model = input.model?.trim() || llm.experimentModel || llm.gradingModel;
  if (!llm.apiKey || !llm.baseUrl || !model) return c.json({ error: "llm_not_configured" }, 400);

  const plans = [...new Set(input.plans)].sort() as GradingPlan[];
  const submissionIds = items.map((it) => it.submissionId);
  const [e] = await db
    .insert(experiments)
    .values({
      name: input.name,
      kind: input.kind,
      plans,
      repeats: input.repeats,
      model,
      submissionIds,
      status: "queued",
      plannedRuns: submissionIds.length * plans.length * input.repeats,
      createdBy: c.var.user!.id,
    })
    .returning();
  try {
    await c.env.EXPERIMENT_WORKFLOW.create({ id: instanceId(e!.id), params: { experimentId: e!.id } });
  } catch (err) {
    console.error("cannot start experiment workflow", err);
    await db
      .update(experiments)
      .set({ status: "failed", lastError: `Không khởi động được workflow: ${String(err)}`.slice(0, 1000), finishedAt: new Date() })
      .where(eq(experiments.id, e!.id));
    return c.json({ error: "start_failed", message: String(err) }, 500);
  }
  return c.json(toSummary(e!, undefined), 201);
});

experimentRoutes.get("/:id", returns(experimentDetailSchema, { summary: "Experiment detail + metrics" }), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const db = c.var.db;
  const e = await db.query.experiments.findFirst({ where: eq(experiments.id, id) });
  if (!e) return c.json({ error: "not_found" }, 404);
  const runs = await loadRuns(db, c.env, e);
  const summary = toSummary(e, {
    done: runs.length,
    failed: runs.filter((r) => r.row.totalScore === null).length,
  });
  return c.json<ExperimentDetail>({
    ...summary,
    metrics: computeMetrics(
      e.plans as GradingPlan[],
      runs.map((r) => r.metric),
    ),
    runs: runs.map((r) => r.row),
  });
});

experimentRoutes.post("/:id/cancel", returns(experimentSummarySchema, { summary: "Cancel running experiment" }), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const db = c.var.db;
  const e = await db.query.experiments.findFirst({ where: eq(experiments.id, id), columns: { status: true } });
  if (!e) return c.json({ error: "not_found" }, 404);
  if (!ACTIVE_STATUSES.includes(e.status as (typeof ACTIVE_STATUSES)[number]))
    return c.json({ error: "not_running", status: e.status }, 409);
  await db
    .update(experiments)
    .set({ status: "cancelled", finishedAt: new Date(), resumeAt: null })
    .where(and(eq(experiments.id, id), inArray(experiments.status, ACTIVE_STATUSES)));
  // Stop even while sleeping on the rate limit (each step also checks the status itself).
  try {
    const inst = await c.env.EXPERIMENT_WORKFLOW.get(instanceId(id));
    await inst.terminate();
  } catch (err) {
    console.warn(`experiment ${id}: terminate failed`, String(err));
  }
  return c.json(await loadSummary(db, id));
});

experimentRoutes.delete("/:id", returns(okSchema, { summary: "Delete experiment" }), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const db = c.var.db;
  const e = await db.query.experiments.findFirst({ where: eq(experiments.id, id), columns: { status: true } });
  if (!e) return c.json({ error: "not_found" }, 404);
  if (ACTIVE_STATUSES.includes(e.status as (typeof ACTIVE_STATUSES)[number]))
    return c.json({ error: "experiment_running" }, 409);
  await db.transaction(async (tx) => {
    // grading_runs.experiment_run_id is ON DELETE SET NULL: delete first so no orphaned grading runs remain.
    const runIds = tx.select({ id: experimentRuns.id }).from(experimentRuns).where(eq(experimentRuns.experimentId, id));
    await tx.delete(gradingRuns).where(inArray(gradingRuns.experimentRunId, runIds));
    await tx.delete(experiments).where(eq(experiments.id, id));
  });
  return c.json({ ok: true });
});

experimentRoutes.get("/:id/export.csv", returnsRaw("text/csv", { summary: "Export results as CSV" }), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const db = c.var.db;
  const e = await db.query.experiments.findFirst({ where: eq(experiments.id, id) });
  if (!e) return c.json({ error: "not_found" }, 404);
  const runs = await loadRuns(db, c.env, e);

  // Criteria columns: union of rubric keys across all assignments present (keeping order of appearance).
  const ds = await loadDataset(db, c.env, { submissionIds: [...new Set(runs.map((r) => r.row.submissionId))] });
  const keys: string[] = [];
  for (const a of ds.assignments) for (const r of a.rubric) if (!keys.includes(r.key)) keys.push(r.key);

  const header = [
    "label",
    "assignment",
    "category",
    "submission_id",
    "plan",
    "prompt_version",
    "repeat",
    "ai_total",
    "gt_total",
    "abs_error",
    ...keys.flatMap((k) => [`ai_${k}`, `gt_${k}`]),
    "flagged",
    "attempts",
    "self_check_errors",
    "leak_detections",
    "error",
    "latency_ms",
    "prompt_tokens",
    "completion_tokens",
  ];
  const rows = runs.map((r) => {
    const { row, item } = r;
    const abs = row.totalScore !== null && row.groundTruthTotal !== null ? Math.abs(row.totalScore - row.groundTruthTotal) : null;
    return [
      row.label,
      r.assignmentCode,
      row.category,
      row.submissionId,
      row.plan,
      { A: "v1", B: "v2", C: "v3" }[row.plan],
      row.repeatIndex,
      row.totalScore,
      row.groundTruthTotal,
      abs,
      ...keys.flatMap((k) => [row.criteria?.[k] ?? null, item?.groundTruth?.[k] ?? null]),
      item?.flagged ? 1 : 0,
      row.attempts,
      row.selfCheckErrors.join(" | "),
      countLeaks(r.log),
      row.error,
      row.latencyMs,
      r.promptTokens,
      r.completionTokens,
    ];
  });
  const safeName = e.name.replace(/[^\w.-]+/g, "_").slice(0, 60) || "experiment";
  return c.body(toCsv(header, rows), 200, {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="${safeName}-${id.slice(0, 8)}.csv"`,
  });
});
