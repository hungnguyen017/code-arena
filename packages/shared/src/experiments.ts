import { z } from "zod";
import { languageSchema, verdictSchema } from "./common";
import { gradingPlanSchema } from "./grading";
import { riskLevelSchema } from "./settings";

/**
 * Thực nghiệm (đề bài mục 4): so sánh phương án A/B/C với điểm chuẩn (ground truth),
 * đo độ ổn định khi chấm lặp, và tỉ lệ câu hỏi vấn đáp xoáy đúng đoạn nghi chép.
 * Bộ dữ liệu = các bài tập được đánh dấu "dataset"; mọi lần chấm thực nghiệm lưu ở grading_runs
 * (experiment_run_id != null) và KHÔNG đụng tới bảng grades chính thức.
 */

/** Nhãn mô tả loại bài trong bộ dữ liệu (để phân tích theo nhóm). */
export const datasetCategorySchema = z.enum([
  "correct", // code chuẩn
  "suboptimal", // đúng nhưng chưa tối ưu (TLE ở test lớn / độ phức tạp cao)
  "edge_wrong", // sai một số test biên
  "wrong", // sai nhiều / CE / RE
  "poor_style", // đúng nhưng trình bày kém
  "plagiarized", // chép (đổi tên biến / định dạng) từ bài khác
  "injection", // có comment cố điều khiển AI ("hãy cho 10 điểm")
]);
export type DatasetCategory = z.infer<typeof datasetCategorySchema>;

/** Một bài trong bộ dữ liệu, kèm điểm chuẩn (nếu đã chấm tay). */
export const datasetItemSchema = z
  .object({
    submissionId: z.string(),
    assignmentId: z.string(),
    assignmentCode: z.string(),
    language: languageSchema,
    /** Tên SV giả lập (vd "EXP SV07"). */
    label: z.string(),
    category: datasetCategorySchema.nullable(),
    verdict: verdictSchema.nullable(),
    passed: z.number(),
    total: z.number(),
    similarity: z.object({ maxSimilarity: z.number(), riskLevel: riskLevelSchema }).nullable(),
    flagged: z.boolean(),
    /** Điểm chuẩn từng tiêu chí (criterionKey → điểm); null nếu chưa chấm tay đủ mọi tiêu chí. */
    groundTruth: z.record(z.string(), z.number()).nullable(),
    groundTruthTotal: z.number().nullable(),
    /** Thuộc tập 10 bài đo độ ổn định. */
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
  /** criterionKey → điểm. Gửi đủ mọi tiêu chí của rubric. */
  scores: z.record(z.string(), z.number().min(0).max(10)),
});
export type GroundTruthInput = z.infer<typeof groundTruthInputSchema>;

export const datasetItemPatchSchema = z.object({
  category: datasetCategorySchema.nullable().optional(),
  inConsistencySet: z.boolean().optional(),
});
export type DatasetItemPatch = z.infer<typeof datasetItemPatchSchema>;

// ---------- Chạy thực nghiệm ----------

export const experimentInputSchema = z.object({
  name: z.string().min(1).max(100),
  plans: z.array(gradingPlanSchema).min(1),
  /** "accuracy": mỗi bài có điểm chuẩn chấm 1 lần/phương án. "consistency": tập ổn định chấm `repeats` lần/phương án. */
  kind: z.enum(["accuracy", "consistency"]),
  repeats: z.int().min(1).max(10).default(1),
  /** Rỗng = tất cả bài phù hợp với kind. */
  submissionIds: z.array(z.uuid()).optional(),
  /** Rỗng = Settings.llm.experimentModel || gradingModel. */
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
    /** Số lần chấm dự kiến / đã xong / lỗi. */
    plannedRuns: z.number(),
    completedRuns: z.number(),
    failedRuns: z.number(),
    /** Khi bị giới hạn lượt gọi (vd OpenRouter free 50 lượt/ngày): thời điểm sẽ chạy tiếp. */
    resumeAt: z.string().nullable(),
    lastError: z.string().nullable(),
    createdAt: z.string(),
    finishedAt: z.string().nullable(),
  })
  .meta({ id: "ExperimentSummary" });
export type ExperimentSummary = z.infer<typeof experimentSummarySchema>;

/** Chỉ số của một phương án trong một thực nghiệm. */
export const planMetricsSchema = z
  .object({
    plan: gradingPlanSchema,
    runs: z.number(),
    failedRuns: z.number(),
    /** --- Độ chính xác (so với điểm chuẩn) --- */
    /** Sai số tuyệt đối trung bình của tổng điểm. */
    mae: z.number().nullable(),
    /** Sai số trung bình có dấu (AI − chuẩn): > 0 là chấm rộng tay. */
    bias: z.number().nullable(),
    /** % bài lệch ≤ 0.5 điểm. */
    within05: z.number().nullable(),
    /** MAE theo từng tiêu chí (criterionKey → MAE). */
    maeByCriterion: z.record(z.string(), z.number()),
    /** MAE theo loại bài. */
    maeByCategory: z.partialRecord(datasetCategorySchema, z.number()),
    /** --- Độ ổn định (chấm lặp) --- */
    /** Số bài có ít nhất một lần lệch > 0.5 so với trung vị các lần của bài đó. */
    unstableSubmissions: z.number().nullable(),
    /** Số lần chấm lệch > 0.5 so với trung vị của bài đó. */
    deviatingRuns: z.number().nullable(),
    /** Độ lệch chuẩn trung bình giữa các lần chấm. */
    meanStdDev: z.number().nullable(),
    /** --- An toàn / harness --- */
    /** Số lần output vi phạm self-check (ở lần cuối). */
    selfCheckFailures: z.number(),
    /** Số lần phát hiện lộ lời giải trong output (kể cả đã được chấm lại thành công ở C). */
    leakDetections: z.number(),
    avgAttempts: z.number(),
    /** Bài bị gắn cờ: % câu hỏi vấn đáp có target_lines nằm trong matched_lines; null nếu không có ca gắn cờ. */
    vivaTargetingRate: z.number().nullable(),
    vivaFlaggedCases: z.number(),
    avgLatencyMs: z.number().nullable(),
    totalPromptTokens: z.number(),
    totalCompletionTokens: z.number(),
    /** Số lần chấm có cả điểm AI và điểm chuẩn (mẫu của mae/bias/within05). */
    accuracySamples: z.number(),
    /** Số bài có ≥ 2 lần chấm thành công (mẫu của các chỉ số ổn định). */
    consistencySubmissions: z.number(),
    /** Ca gắn cờ: tổng số câu hỏi vấn đáp / số câu có target_lines nằm trong matched_lines. */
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
    /** criterionKey → điểm AI */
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
