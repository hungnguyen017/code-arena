import { z } from "zod";
import type { GradeView } from "./grading";
import { functionSignatureSchema, normalizeTestCase, type FunctionSignature } from "./signature";

/**
 * Hợp đồng API cho bài tập, bài nộp, kết quả chạy test và chỉ số code.
 * Backend validate body bằng các schema *Input; frontend dùng các type *Response.
 */

export const languageSchema = z.enum(["cpp", "python"]);
export type Language = z.infer<typeof languageSchema>;

export const verdictSchema = z.enum(["AC", "WA", "TLE", "MLE", "RE", "CE"]);
export type Verdict = z.infer<typeof verdictSchema>;

export const submissionStatusSchema = z.enum(["queued", "running", "judged", "error"]);
export type SubmissionStatus = z.infer<typeof submissionStatusSchema>;

// ---------- Input (body gửi lên) ----------

/** Test case: input = mảng JSON đối số (vd `[1, 2]`), expectedOutput = giá trị JSON trả về (vd `3`). Xem signature.ts. */
export const testCaseInputSchema = z.object({
  /** Có id = cập nhật test cũ; không có = thêm mới. Test cũ không còn trong danh sách = xoá. */
  id: z.uuid().optional(),
  input: z.string().max(1_000_000),
  expectedOutput: z.string().max(64_000),
  isSample: z.boolean(),
  note: z.string().max(200).nullable().optional(),
});
export type TestCaseInput = z.infer<typeof testCaseInputSchema>;

export const rubricCriterionInputSchema = z.object({
  id: z.uuid().optional(),
  key: z.string().regex(/^[a-z][a-z0-9_]*$/, "chỉ gồm a-z, 0-9, _"),
  name: z.string().min(1).max(100),
  description: z.string().max(1000),
  maxPoints: z.number().positive().max(10),
});
export type RubricCriterionInput = z.infer<typeof rubricCriterionInputSchema>;

export const RUBRIC_TOTAL = 10;

export const assignmentInputSchema = z
  .object({
    code: z.string().min(1).max(20),
    title: z.string().min(1).max(200),
    statementMd: z.string().min(1),
    /** Ngôn ngữ sinh viên được chọn khi làm bài (mặc định cả hai). */
    languages: z.array(languageSchema).min(1).refine((l) => new Set(l).size === l.length, "trùng ngôn ngữ"),
    /** Chữ ký hàm sinh viên phải viết; hệ thống tự gọi hàm với từng test. */
    signature: functionSignatureSchema,
    referenceSolution: z.string().nullable(),
    timeLimitMs: z.int().min(100).max(30_000),
    memoryLimitMb: z.int().min(16).max(512),
    /** ISO 8601 hoặc null (không hạn). */
    deadlineAt: z.iso.datetime({ offset: true }).nullable(),
    testCases: z.array(testCaseInputSchema).min(1).max(32),
    rubric: z.array(rubricCriterionInputSchema).min(1).max(10),
  })
  .refine((a) => Math.abs(a.rubric.reduce((s, c) => s + c.maxPoints, 0) - RUBRIC_TOTAL) < 1e-6, {
    message: `Tổng điểm rubric phải bằng ${RUBRIC_TOTAL}`,
    path: ["rubric"],
  })
  .refine((a) => new Set(a.rubric.map((c) => c.key)).size === a.rubric.length, {
    message: "key tiêu chí bị trùng",
    path: ["rubric"],
  })
  .superRefine((a, ctx) => {
    a.testCases.forEach((t, i) => {
      const r = normalizeTestCase(a.signature, t.input, t.expectedOutput);
      if (!r.ok) ctx.addIssue({ code: "custom", message: `Test ${i + 1}: ${r.error}`, path: ["testCases", i] });
    });
  });
export type AssignmentInput = z.infer<typeof assignmentInputSchema>;

export const submitInputSchema = z.object({ language: languageSchema, sourceCode: z.string().min(1).max(100_000) });
export type SubmitInput = z.infer<typeof submitInputSchema>;

/** "Chạy thử": chạy với test mẫu, không lưu. */
export const runInputSchema = z.object({ language: languageSchema, sourceCode: z.string().min(1).max(100_000) });
export type RunInput = z.infer<typeof runInputSchema>;

// ---------- Response ----------

export type TestCase = {
  id: string;
  ord: number;
  input: string;
  expectedOutput: string;
  isSample: boolean;
  note: string | null;
};

export type RubricCriterion = {
  id: string;
  ord: number;
  key: string;
  name: string;
  description: string;
  maxPoints: number;
};

export type GradingStatus = "open" | "grading" | "graded";

export type AssignmentSummary = {
  id: string;
  code: string;
  title: string;
  languages: Language[];
  deadlineAt: string | null;
  gradingStatus: GradingStatus;
  testCaseCount: number;
  /** GV: số sinh viên đã nộp. SV: số lần mình đã nộp. */
  submissionCount: number;
  /** Chỉ SV: trạng thái bài nộp mới nhất của mình. */
  myLatest: { id: string; status: SubmissionStatus; verdict: Verdict | null } | null;
  /** Thuộc bộ dữ liệu thực nghiệm (chỉ GV thấy; không chấm chính thức). */
  isDataset: boolean;
};

/** GV thấy đủ; SV: referenceSolution = null, testCases chỉ gồm test mẫu. */
export type AssignmentDetail = {
  id: string;
  code: string;
  title: string;
  /** Chỉ mô tả bài toán + ràng buộc; không chứa code (ví dụ hiển thị từ test mẫu). */
  statementMd: string;
  languages: Language[];
  /** null = bài cũ kiểu stdin/stdout (không còn chấm được). Code khung = templateFor(signature, language). */
  signature: FunctionSignature | null;
  referenceSolution: string | null;
  timeLimitMs: number;
  memoryLimitMb: number;
  deadlineAt: string | null;
  gradingStatus: GradingStatus;
  testCases: TestCase[];
  hiddenTestCount: number;
  rubric: RubricCriterion[];
  /** Thuộc bộ dữ liệu thực nghiệm (chỉ GV thấy; không chấm chính thức). */
  isDataset: boolean;
};

export type TestRunView = {
  testCaseId: string;
  ord: number;
  isSample: boolean;
  verdict: Verdict;
  timeMs: number | null;
  memoryKb: number | null;
  /** Chỉ có với test mẫu (SV) hoặc mọi test (GV). */
  input?: string;
  expectedOutput?: string;
  stdout?: string;
  stderr?: string;
};

export type StyleIssue = { line: number; rule: string; message: string };

export type CodeMetrics = {
  loc: number;
  sloc: number;
  commentLines: number;
  maxNestingDepth: number;
  functionCount: number;
  longestFunctionLines: number;
  styleIssues: StyleIssue[];
};

export type SubmissionDetail = {
  id: string;
  assignmentId: string;
  student: { id: string; name: string; email: string };
  language: Language;
  sourceCode: string;
  status: SubmissionStatus;
  /** Verdict tổng: AC nếu mọi test AC; ngược lại verdict của test lỗi đầu tiên (CE ưu tiên). */
  verdict: Verdict | null;
  passed: number;
  total: number;
  compileError: string | null;
  errorMessage: string | null;
  tests: TestRunView[];
  metrics: CodeMetrics | null;
  /** Điểm + nhận xét AI (null nếu chưa chấm; SV không thấy khi đang chờ GV duyệt). */
  grade: GradeView | null;
  createdAt: string;
  judgedAt: string | null;
};

/** GV: danh sách bài nộp của một bài tập (mới nhất trước). */
export type SubmissionListItem = {
  id: string;
  student: { id: string; name: string; email: string };
  language: Language;
  status: SubmissionStatus;
  verdict: Verdict | null;
  passed: number;
  total: number;
  createdAt: string;
  /** true nếu là lần nộp mới nhất của SV đó (bài được chấm). */
  isLatest: boolean;
};

export type RunResult = {
  compileError: string | null;
  tests: TestRunView[];
};

/** Tính verdict tổng từ danh sách verdict theo thứ tự test. */
export function overallVerdict(verdicts: Verdict[]): Verdict | null {
  if (verdicts.length === 0) return null;
  if (verdicts.includes("CE")) return "CE";
  return verdicts.find((v) => v !== "AC") ?? "AC";
}
