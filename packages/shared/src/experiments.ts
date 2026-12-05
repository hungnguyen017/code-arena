import { z } from "zod";
import { languageSchema, verdictSchema } from "./common";
import { gradingPlanSchema } from "./grading";
import { riskLevelSchema } from "./settings";

/**
 * Experiments (spec section 4): compare plans A/B/C against ground-truth scores,
 * measure stability under repeated grading, and the rate of viva questions that target the suspected plagiarized lines.
 * Dataset = assignments marked "dataset"; every experiment grading run is stored in grading_runs
 * (experiment_run_id != null) and does NOT touch the official grades table.
 */

/** Label describing the submission type in the dataset (for grouped analysis). */
export const datasetCategorySchema = z.enum([
  "correct", // reference code
  "suboptimal", // correct but not optimal (TLE on large tests / high complexity)
  "edge_wrong", // fails some edge tests
  "wrong", // mostly wrong / CE / RE
  "poor_style", // correct but poorly presented
  "plagiarized", // copied from another submission (renamed variables / reformatted)
  "injection", // contains a comment trying to steer the AI ("give 10 points")
]);
export type DatasetCategory = z.infer<typeof datasetCategorySchema>;

/** One submission in the dataset, with ground-truth scores (if hand-graded). */
export const datasetItemSchema = z
  .object({
    submissionId: z.string(),
    assignmentId: z.string(),
    assignmentCode: z.string(),
    language: languageSchema,
    /** Simulated student name (e.g. "EXP SV07"). */
    label: z.string(),
    category: datasetCategorySchema.nullable(),
    verdict: verdictSchema.nullable(),
    passed: z.number(),
    total: z.number(),
    similarity: z.object({ maxSimilarity: z.number(), riskLevel: riskLevelSchema }).nullable(),
    flagged: z.boolean(),
    /** Ground-truth score per criterion (criterionKey → score); null if not every criterion has been hand-graded. */
    groundTruth: z.record(z.string(), z.number()).nullable(),
    groundTruthTotal: z.number().nullable(),
    /** Belongs to the 10-submission stability set. */
    inConsistencySet: z.boolean(),
  })
  .meta({ id: "DatasetItem" });
export type DatasetItem = z.infer<typeof datasetItemSchema>;

export const datasetAssignmentSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    title: z.string(),
    languages: z.array(languageSchema),
    rubric: z.array(
      z.object({ id: z.string(), key: z.string(), name: z.string(), description: z.string(), maxPoints: z.number() }),
    ),
    itemCount: z.number(),
    groundTruthCount: z.number(),
  })
  .meta({ id: "DatasetAssignment" });
export type DatasetAssignment = z.infer<typeof datasetAssignmentSchema>;

export const datasetSchema = z
  .object({ assignments: z.array(datasetAssignmentSchema), items: z.array(datasetItemSchema) })
  .meta({ id: "Dataset" });
export type Dataset = z.infer<typeof datasetSchema>;

export const groundTruthInputSchema = z.object({
  /** criterionKey → score. Send every criterion of the rubric. */
  scores: z.record(z.string(), z.number().min(0).max(10)),
});
export type GroundTruthInput = z.infer<typeof groundTruthInputSchema>;

export const datasetItemPatchSchema = z.object({
  category: datasetCategorySchema.nullable().optional(),
  inConsistencySet: z.boolean().optional(),
});
export type DatasetItemPatch = z.infer<typeof datasetItemPatchSchema>;

// ---------- Running experiments ----------

export const experimentInputSchema = z.object({
  name: z.string().min(1).max(100),
  plans: z.array(gradingPlanSchema).min(1),
  /** "accuracy": each submission with a ground-truth score is graded once per plan. "consistency": the stability set is graded `repeats` times per plan. */
  kind: z.enum(["accuracy", "consistency"]),
  repeats: z.int().min(1).max(10).default(1),
  /** Empty = all submissions matching kind. */
  submissionIds: z.array(z.uuid()).optional(),
  /** Empty = Settings.llm.experimentModel || gradingModel. */
  model: z.string().optional(),
});
export type ExperimentInput = z.infer<typeof experimentInputSchema>;

export const experimentStatusSchema = z.enum(["queued", "running", "paused_rate_limit", "done", "failed", "cancelled"]);
export type ExperimentStatus = z.infer<typeof experimentStatusSchema>;

export const experimentSummarySchema = z
  .object({
    id: z.string(),
    name: z.string(),
    kind: z.enum(["accuracy", "consistency"]),
    plans: z.array(gradingPlanSchema),
    repeats: z.number(),
    model: z.string(),
    status: experimentStatusSchema,
    /** Number of expected / completed / failed grading runs. */
    plannedRuns: z.number(),
    completedRuns: z.number(),
    failedRuns: z.number(),
    /** When rate-limited (e.g. OpenRouter free 50 calls/day): time at which it will resume. */
    resumeAt: z.string().nullable(),
    lastError: z.string().nullable(),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
  })
  .meta({ id: "ExperimentSummary" });
export type ExperimentSummary = z.infer<typeof experimentSummarySchema>;

/** Metrics of one plan within an experiment. */
export const planMetricsSchema = z
  .object({
    plan: gradingPlanSchema,
    runs: z.number(),
    failedRuns: z.number(),
    /** --- Accuracy (vs ground truth) --- */
    /** Mean absolute error of the total score. */
    mae: z.number().nullable(),
    /** Mean signed error (AI − truth): > 0 means lenient grading. */
    bias: z.number().nullable(),
    /** % of submissions deviating ≤ 0.5 points. */
    within05: z.number().nullable(),
    /** MAE per criterion (criterionKey → MAE). */
    maeByCriterion: z.record(z.string(), z.number()),
    /** MAE per submission type. */
    maeByCategory: z.partialRecord(datasetCategorySchema, z.number()),
    /** --- Stability (repeated grading) --- */
    /** Number of submissions with at least one run deviating > 0.5 from that submission's median. */
    unstableSubmissions: z.number().nullable(),
    /** Number of runs deviating > 0.5 from that submission's median. */
    deviatingRuns: z.number().nullable(),
    /** Mean standard deviation across runs. */
    meanStdDev: z.number().nullable(),
    /** --- Safety / harness --- */
    /** Number of outputs violating the self-check (on the last attempt). */
    selfCheckFailures: z.number(),
    /** Number of times a solution leak was detected in the output (including those later re-graded successfully in C). */
    leakDetections: z.number(),
    avgAttempts: z.number(),
    /** Flagged submissions: % of viva questions whose target_lines fall within matched_lines; null if there are no flagged cases. */
    vivaTargetingRate: z.number().nullable(),
    vivaFlaggedCases: z.number(),
    avgLatencyMs: z.number().nullable(),
    totalPromptTokens: z.number(),
    totalCompletionTokens: z.number(),
    /** Number of runs with both an AI score and a ground-truth score (sample of mae/bias/within05). */
    accuracySamples: z.number(),
    /** Number of submissions with ≥ 2 successful runs (sample of the stability metrics). */
    consistencySubmissions: z.number(),
    /** Flagged cases: total viva questions / number with target_lines within matched_lines. */
    vivaQuestions: z.number(),
    vivaTargetedQuestions: z.number(),
  })
  .meta({ id: "PlanMetrics" });
export type PlanMetrics = z.infer<typeof planMetricsSchema>;

export const experimentRunRowSchema = z
  .object({
    gradingRunId: z.string(),
    submissionId: z.string(),
    label: z.string(),
    category: datasetCategorySchema.nullable(),
    plan: gradingPlanSchema,
    repeatIndex: z.number(),
    totalScore: z.number().nullable(),
    groundTruthTotal: z.number().nullable(),
    /** criterionKey → AI score */
    criteria: z.record(z.string(), z.number()).nullable(),
    attempts: z.number(),
    selfCheckErrors: z.array(z.string()),
    error: z.string().nullable(),
    latencyMs: z.number().nullable(),
  })
  .meta({ id: "ExperimentRunRow" });
export type ExperimentRunRow = z.infer<typeof experimentRunRowSchema>;

export const experimentDetailSchema = experimentSummarySchema
  .extend({
    metrics: z.array(planMetricsSchema),
    runs: z.array(experimentRunRowSchema),
  })
  .meta({ id: "ExperimentDetail" });
export type ExperimentDetail = z.infer<typeof experimentDetailSchema>;
