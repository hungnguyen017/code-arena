import { z } from "zod";
import type { CodeMetrics } from "./assignments";
import { studentRefSchema, submissionStatusSchema, verdictSchema, type Verdict } from "./common";
import { riskLevelSchema, type SettingsValues } from "./settings";
import type { FunctionSignature } from "./signature";

/**
 * Hợp đồng cho phần chấm điểm AI và kết nối Nhóm 1.1.
 * Tên trường của API Nhóm 1.1 và output AI giữ snake_case đúng như đề bài.
 */

// ---------- Nhóm 1.1 (đề bài mục 2) ----------

export type RiskLevel = z.infer<typeof riskLevelSchema>;

export type SimilarityScanRequest = {
  assignment_id: string;
  language: "cpp" | "python";
  template_code: string;
  submissions: { submission_id: string; student_id: string; source_code: string }[];
};

export const similarityScanAcceptedSchema = z
  .object({ scan_id: z.string(), status: z.literal("processing") })
  .meta({ id: "SimilarityScanAccepted" });
export type SimilarityScanAccepted = z.infer<typeof similarityScanAcceptedSchema>;

export const matchedLinesSchema = z.object({ from_line: z.int(), to_line: z.int() });
export type MatchedLines = z.infer<typeof matchedLinesSchema>;

export const similarityResultSchema = z
  .object({
    submission_id: z.string(),
    student_id: z.string(),
    max_similarity: z.number(),
    matched_with_submission_id: z.string().nullable(),
    matched_lines: z.array(matchedLinesSchema),
    ai_explanation: z.string(),
    risk_level: riskLevelSchema,
    report_url: z.string(),
  })
  .meta({ id: "SimilarityResult" });
export type SimilarityResult = z.infer<typeof similarityResultSchema>;

export const similarityScanResponseSchema = z
  .object({
    scan_id: z.string(),
    status: z.enum(["processing", "done", "failed"]),
    results: z.array(similarityResultSchema).optional(),
  })
  .meta({ id: "SimilarityScanResponse" });
export type SimilarityScanResponse = z.infer<typeof similarityScanResponseSchema>;

/** Luật gắn cờ nghi chép (Settings → plagiarism). */
export function isPlagiarismFlagged(
  r: Pick<SimilarityResult, "risk_level" | "max_similarity"> | null,
  rule: Pick<SettingsValues["plagiarism"], "riskLevels" | "minSimilarity">,
): boolean {
  if (!r) return false;
  return rule.riskLevels.includes(r.risk_level) || (rule.minSimilarity !== null && r.max_similarity >= rule.minSimilarity);
}

// ---------- Output AI (đề bài mục 3.2) ----------

export const vivaQuestionSchema = z.object({
  question: z.string(),
  target_lines: z.object({ from_line: z.int(), to_line: z.int() }),
  expected_answer: z.string(),
});

export const gradingOutputSchema = z.object({
  criteria: z.array(
    z.object({
      key: z.string(),
      score: z.number(),
      max_score: z.number(),
      reasoning: z.string(),
    }),
  ),
  total_score: z.number(),
  feedback_for_student: z.object({
    strengths: z.array(z.string()),
    weaknesses: z.array(z.string()),
    suggestions: z.array(z.string()),
  }),
  plagiarism_flag: z.boolean(),
  viva_questions: z.array(vivaQuestionSchema),
});
export type GradingOutput = z.infer<typeof gradingOutputSchema>;
export type VivaQuestion = z.infer<typeof vivaQuestionSchema>;

export const gradingPlanSchema = z.enum(["A", "B", "C"]);
export type GradingPlan = z.infer<typeof gradingPlanSchema>;
export type PromptVersion = "v1" | "v2" | "v3";

/** Phương án thực nghiệm (đề bài mục 4). Chấm chính thức dùng plan theo prompt mặc định. */
export const PLAN_BY_PROMPT: Record<PromptVersion, GradingPlan> = { v1: "A", v2: "B", v3: "C" };

// ---------- API chấm bài ----------

export const reviewStatusSchema = z.enum(["auto", "pending_review", "approved", "overridden"]);
export type ReviewStatus = z.infer<typeof reviewStatusSchema>;

export const assignmentGradingStateSchema = z
  .object({
    gradingStatus: z.enum(["open", "grading", "graded"]),
    /** Bước hiện tại của lần chấm gần nhất (để hiển thị tiến độ). */
    scan: z.object({ status: z.string(), requestedAt: z.string(), completedAt: z.string().nullable() }).nullable(),
    graded: z.number(),
    total: z.number(),
  })
  .meta({ id: "AssignmentGradingState" });
export type AssignmentGradingState = z.infer<typeof assignmentGradingStateSchema>;

/** Điểm + nhận xét của một bài nộp. SV chỉ nhận khi reviewStatus khác pending_review, và không có vivaQuestions. */
export const gradeViewSchema = z
  .object({
    gradingRunId: z.string(),
    /** Điểm AI. */
    aiTotalScore: z.number(),
    /** Điểm cuối cùng (GV sửa nếu có). */
    finalScore: z.number(),
    maxScore: z.number(),
    reviewStatus: reviewStatusSchema,
    teacherNote: z.string().nullable(),
    criteria: z.array(
      z.object({ key: z.string(), name: z.string(), score: z.number(), maxScore: z.number(), reasoning: z.string() }),
    ),
    feedback: gradingOutputSchema.shape.feedback_for_student,
    plagiarismFlag: z.boolean(),
    /** Chỉ GV. */
    vivaQuestions: z.array(vivaQuestionSchema).optional(),
    /** Chỉ GV: thông tin lần chấm. */
    run: z
      .object({
        plan: gradingPlanSchema,
        promptVersion: z.string(),
        model: z.string(),
        attempts: z.number(),
        latencyMs: z.number().nullable(),
      })
      .optional(),
    gradedAt: z.string(),
  })
  .meta({ id: "GradeView" });
export type GradeView = z.infer<typeof gradeViewSchema>;

/** Một dòng bảng điểm (GV): bài nộp mới nhất của mỗi SV. */
export const gradebookRowSchema = z
  .object({
    student: studentRefSchema,
    submission: z.object({
      id: z.string(),
      status: submissionStatusSchema,
      verdict: verdictSchema.nullable(),
      passed: z.number(),
      total: z.number(),
      createdAt: z.string(),
    }),
    similarity: z
      .object({
        maxSimilarity: z.number(),
        riskLevel: riskLevelSchema,
        reportUrl: z.string().nullable(),
        matchedLines: z.array(matchedLinesSchema),
        aiExplanation: z.string().nullable(),
      })
      .nullable(),
    flagged: z.boolean(),
    grade: gradeViewSchema.nullable(),
  })
  .meta({ id: "GradebookRow" });
export type GradebookRow = z.infer<typeof gradebookRowSchema>;

export const gradeUpdateInputSchema = z.object({
  action: z.enum(["approve", "override"]),
  /** Bắt buộc khi override. */
  teacherScore: z.number().min(0).max(10).optional(),
  teacherNote: z.string().max(2000).nullable().optional(),
});
export type GradeUpdateInput = z.infer<typeof gradeUpdateInputSchema>;

/** Ngữ cảnh đưa vào AI Harness (backend build từ DB). */
export type GradingContext = {
  assignment: {
    code: string;
    title: string;
    statementMd: string;
    language: "cpp" | "python";
    referenceSolution: string | null;
    /** Chữ ký hàm sinh viên phải viết (bài kiểu "viết hàm"); null/không có = bài cũ kiểu stdin/stdout. */
    signature?: FunctionSignature | null;
  };
  rubric: { key: string; name: string; description: string; maxPoints: number }[];
  submission: { id: string; sourceCode: string };
  tests: {
    passed: number;
    total: number;
    compileError: string | null;
    runs: { ord: number; isSample: boolean; verdict: Verdict; timeMs: number | null; memoryKb: number | null }[];
  };
  metrics: CodeMetrics | null;
  similarity: SimilarityResult | null;
  /** Kết quả luật gắn cờ (code quyết định, AI phải khớp). */
  flagged: boolean;
  vivaQuestionCount: number;
};
