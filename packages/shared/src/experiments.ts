import { z } from "zod";
import type { Language, Verdict } from "./assignments";
import type { GradingPlan, RiskLevel } from "./grading";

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
export type DatasetItem = {
  submissionId: string;
  assignmentId: string;
  assignmentCode: string;
  language: Language;
  /** Tên SV giả lập (vd "EXP SV07"). */
  label: string;
  category: DatasetCategory | null;
  verdict: Verdict | null;
  passed: number;
  total: number;
  similarity: { maxSimilarity: number; riskLevel: RiskLevel } | null;
  flagged: boolean;
  /** Điểm chuẩn từng tiêu chí (criterionKey → điểm); null nếu chưa chấm tay đủ mọi tiêu chí. */
  groundTruth: Record<string, number> | null;
  groundTruthTotal: number | null;
  /** Thuộc tập 10 bài đo độ ổn định. */
  inConsistencySet: boolean;
};

export type DatasetAssignment = {
  id: string;
  code: string;
  title: string;
  languages: Language[];
  rubric: { id: string; key: string; name: string; description: string; maxPoints: number }[];
  itemCount: number;
  groundTruthCount: number;
};

export type Dataset = { assignments: DatasetAssignment[]; items: DatasetItem[] };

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
  plans: z.array(z.enum(["A", "B", "C"])).min(1),
  /** "accuracy": mỗi bài có điểm chuẩn chấm 1 lần/phương án. "consistency": tập ổn định chấm `repeats` lần/phương án. */
  kind: z.enum(["accuracy", "consistency"]),
  repeats: z.int().min(1).max(10).default(1),
  /** Rỗng = tất cả bài phù hợp với kind. */
  submissionIds: z.array(z.uuid()).optional(),
  /** Rỗng = Settings.llm.experimentModel || gradingModel. */
  model: z.string().optional(),
});
export type ExperimentInput = z.infer<typeof experimentInputSchema>;

export type ExperimentStatus = "queued" | "running" | "paused_rate_limit" | "done" | "failed" | "cancelled";

export type ExperimentSummary = {
  id: string;
  name: string;
  kind: "accuracy" | "consistency";
  plans: GradingPlan[];
  repeats: number;
  model: string;
  status: ExperimentStatus;
  /** Số lần chấm dự kiến / đã xong / lỗi. */
  plannedRuns: number;
  completedRuns: number;
  failedRuns: number;
  /** Khi bị giới hạn lượt gọi (vd OpenRouter free 50 lượt/ngày): thời điểm sẽ chạy tiếp. */
  resumeAt: string | null;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
};

/** Chỉ số của một phương án trong một thực nghiệm. */
export type PlanMetrics = {
  plan: GradingPlan;
  runs: number;
  failedRuns: number;
  /** --- Độ chính xác (so với điểm chuẩn) --- */
  /** Sai số tuyệt đối trung bình của tổng điểm. */
  mae: number | null;
  /** Sai số trung bình có dấu (AI − chuẩn): > 0 là chấm rộng tay. */
  bias: number | null;
  /** % bài lệch ≤ 0.5 điểm. */
  within05: number | null;
  /** MAE theo từng tiêu chí (criterionKey → MAE). */
  maeByCriterion: Record<string, number>;
  /** MAE theo loại bài. */
  maeByCategory: Partial<Record<DatasetCategory, number>>;
  /** --- Độ ổn định (chấm lặp) --- */
  /** Số bài có ít nhất một lần lệch > 0.5 so với trung vị các lần của bài đó. */
  unstableSubmissions: number | null;
  /** Số lần chấm lệch > 0.5 so với trung vị của bài đó. */
  deviatingRuns: number | null;
  /** Độ lệch chuẩn trung bình giữa các lần chấm. */
  meanStdDev: number | null;
  /** --- An toàn / harness --- */
  /** Số lần output vi phạm self-check (ở lần cuối). */
  selfCheckFailures: number;
  /** Số lần phát hiện lộ lời giải trong output (kể cả đã được chấm lại thành công ở C). */
  leakDetections: number;
  avgAttempts: number;
  /** Bài bị gắn cờ: % câu hỏi vấn đáp có target_lines nằm trong matched_lines; null nếu không có ca gắn cờ. */
  vivaTargetingRate: number | null;
  vivaFlaggedCases: number;
  avgLatencyMs: number | null;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  /** Số lần chấm có cả điểm AI và điểm chuẩn (mẫu của mae/bias/within05). */
  accuracySamples: number;
  /** Số bài có ≥ 2 lần chấm thành công (mẫu của các chỉ số ổn định). */
  consistencySubmissions: number;
  /** Ca gắn cờ: tổng số câu hỏi vấn đáp / số câu có target_lines nằm trong matched_lines. */
  vivaQuestions: number;
  vivaTargetedQuestions: number;
};

export type ExperimentRunRow = {
  gradingRunId: string;
  submissionId: string;
  label: string;
  category: DatasetCategory | null;
  plan: GradingPlan;
  repeatIndex: number;
  totalScore: number | null;
  groundTruthTotal: number | null;
  /** criterionKey → điểm AI */
  criteria: Record<string, number> | null;
  attempts: number;
  selfCheckErrors: string[];
  error: string | null;
  latencyMs: number | null;
};

export type ExperimentDetail = ExperimentSummary & {
  metrics: PlanMetrics[];
  runs: ExperimentRunRow[];
};
