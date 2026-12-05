import { z } from "zod";
import type { CodeMetrics, SubmissionStatus, Verdict } from "./assignments";
import type { SettingsValues } from "./settings";
import type { FunctionSignature } from "./signature";

/**
 * Hợp đồng cho phần chấm điểm AI và kết nối Nhóm 1.1.
 * Tên trường của API Nhóm 1.1 và output AI giữ snake_case đúng như đề bài.
 */

// ---------- Nhóm 1.1 (đề bài mục 2) ----------

export type RiskLevel = "low" | "medium" | "high";

export type SimilarityScanRequest = {
  assignment_id: string;
  language: "cpp" | "python";
  template_code: string;
  submissions: { submission_id: string; student_id: string; source_code: string }[];
};

export type SimilarityScanAccepted = { scan_id: string; status: "processing" };

export type MatchedLines = { from_line: number; to_line: number };

export type SimilarityResult = {
  submission_id: string;
  student_id: string;
  max_similarity: number;
  matched_with_submission_id: string | null;
  matched_lines: MatchedLines[];
  ai_explanation: string;
  risk_level: RiskLevel;
  report_url: string;
};

export type SimilarityScanResponse = {
  scan_id: string;
  status: "processing" | "done" | "failed";
  results?: SimilarityResult[];
};

export const similarityScanResponseSchema = z.object({
  scan_id: z.string(),
  status: z.enum(["processing", "done", "failed"]),
  results: z
    .array(
      z.object({
        submission_id: z.string(),
        student_id: z.string(),
        max_similarity: z.number(),
        matched_with_submission_id: z.string().nullable(),
        matched_lines: z.array(z.object({ from_line: z.int(), to_line: z.int() })),
        ai_explanation: z.string(),
        risk_level: z.enum(["low", "medium", "high"]),
        report_url: z.string(),
      }),
    )
    .optional(),
});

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

export type GradingPlan = "A" | "B" | "C";
export type PromptVersion = "v1" | "v2" | "v3";

/** Phương án thực nghiệm (đề bài mục 4). Chấm chính thức dùng plan theo prompt mặc định. */
export const PLAN_BY_PROMPT: Record<PromptVersion, GradingPlan> = { v1: "A", v2: "B", v3: "C" };

// ---------- API chấm bài ----------

export type ReviewStatus = "auto" | "pending_review" | "approved" | "overridden";

export type AssignmentGradingState = {
  gradingStatus: "open" | "grading" | "graded";
  /** Bước hiện tại của lần chấm gần nhất (để hiển thị tiến độ). */
  scan: { status: string; requestedAt: string; completedAt: string | null } | null;
  graded: number;
  total: number;
};

/** Một dòng bảng điểm (GV): bài nộp mới nhất của mỗi SV. */
export type GradebookRow = {
  student: { id: string; name: string; email: string };
  submission: {
    id: string;
    status: SubmissionStatus;
    verdict: Verdict | null;
    passed: number;
    total: number;
    createdAt: string;
  };
  similarity: {
    maxSimilarity: number;
    riskLevel: RiskLevel;
    reportUrl: string | null;
    matchedLines: MatchedLines[];
    aiExplanation: string | null;
  } | null;
  flagged: boolean;
  grade: GradeView | null;
};

/** Điểm + nhận xét của một bài nộp. SV chỉ nhận khi reviewStatus khác pending_review, và không có vivaQuestions. */
export type GradeView = {
  gradingRunId: string;
  /** Điểm AI. */
  aiTotalScore: number;
  /** Điểm cuối cùng (GV sửa nếu có). */
  finalScore: number;
  maxScore: number;
  reviewStatus: ReviewStatus;
  teacherNote: string | null;
  criteria: { key: string; name: string; score: number; maxScore: number; reasoning: string }[];
  feedback: GradingOutput["feedback_for_student"];
  plagiarismFlag: boolean;
  /** Chỉ GV. */
  vivaQuestions?: VivaQuestion[];
  /** Chỉ GV: thông tin lần chấm. */
  run?: { plan: GradingPlan; promptVersion: string; model: string; attempts: number; latencyMs: number | null };
  gradedAt: string;
};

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
