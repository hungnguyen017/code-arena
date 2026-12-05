import { z } from "zod";
import { languageSchema, studentRefSchema, submissionStatusSchema, verdictSchema, type Verdict } from "./common";
import { gradeViewSchema } from "./grading";
import { functionSignatureSchema, normalizeTestCase } from "./signature";

export { languageSchema, submissionStatusSchema, verdictSchema };
export type { Language, SubmissionStatus, Verdict } from "./common";

/**
 * Hợp đồng API cho bài tập, bài nộp, kết quả chạy test và chỉ số code.
 * Backend validate body bằng các schema *Input; frontend dùng các type *Response.
 */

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
// Schema response chỉ dùng cho tài liệu OpenAPI (không validate lúc chạy); type = z.infer.

export const testCaseSchema = z
  .object({
    id: z.string(),
    ord: z.number(),
    input: z.string(),
    expectedOutput: z.string(),
    isSample: z.boolean(),
    note: z.string().nullable(),
  })
  .meta({ id: "TestCase" });
export type TestCase = z.infer<typeof testCaseSchema>;

export const rubricCriterionSchema = z
  .object({
    id: z.string(),
    ord: z.number(),
    key: z.string(),
    name: z.string(),
    description: z.string(),
    maxPoints: z.number(),
  })
  .meta({ id: "RubricCriterion" });
export type RubricCriterion = z.infer<typeof rubricCriterionSchema>;

export const gradingStatusSchema = z.enum(["open", "grading", "graded"]);
export type GradingStatus = z.infer<typeof gradingStatusSchema>;

export const assignmentSummarySchema = z
  .object({
    id: z.string(),
    code: z.string(),
    title: z.string(),
    languages: z.array(languageSchema),
    deadlineAt: z.string().nullable(),
    gradingStatus: gradingStatusSchema,
    testCaseCount: z.number(),
    /** GV: số sinh viên đã nộp. SV: số lần mình đã nộp. */
    submissionCount: z.number(),
    /** Chỉ SV: trạng thái bài nộp mới nhất của mình. */
    myLatest: z.object({ id: z.string(), status: submissionStatusSchema, verdict: verdictSchema.nullable() }).nullable(),
    /** Thuộc bộ dữ liệu thực nghiệm (chỉ GV thấy; không chấm chính thức). */
    isDataset: z.boolean(),
  })
  .meta({ id: "AssignmentSummary" });
export type AssignmentSummary = z.infer<typeof assignmentSummarySchema>;

/** GV thấy đủ; SV: referenceSolution = null, testCases chỉ gồm test mẫu. */
export const assignmentDetailSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    title: z.string(),
    /** Chỉ mô tả bài toán + ràng buộc; không chứa code (ví dụ hiển thị từ test mẫu). */
    statementMd: z.string(),
    languages: z.array(languageSchema),
    /** null = bài cũ kiểu stdin/stdout (không còn chấm được). Code khung = templateFor(signature, language). */
    signature: functionSignatureSchema.nullable(),
    referenceSolution: z.string().nullable(),
    timeLimitMs: z.number(),
    memoryLimitMb: z.number(),
    deadlineAt: z.string().nullable(),
    gradingStatus: gradingStatusSchema,
    testCases: z.array(testCaseSchema),
    hiddenTestCount: z.number(),
    rubric: z.array(rubricCriterionSchema),
    /** Thuộc bộ dữ liệu thực nghiệm (chỉ GV thấy; không chấm chính thức). */
    isDataset: z.boolean(),
  })
  .meta({ id: "AssignmentDetail" });
export type AssignmentDetail = z.infer<typeof assignmentDetailSchema>;

export const testRunViewSchema = z
  .object({
    testCaseId: z.string(),
    ord: z.number(),
    isSample: z.boolean(),
    verdict: verdictSchema,
    timeMs: z.number().nullable(),
    memoryKb: z.number().nullable(),
    /** Chỉ có với test mẫu (SV) hoặc mọi test (GV). */
    input: z.string().optional(),
    expectedOutput: z.string().optional(),
    stdout: z.string().optional(),
    stderr: z.string().optional(),
  })
  .meta({ id: "TestRunView" });
export type TestRunView = z.infer<typeof testRunViewSchema>;

export const styleIssueSchema = z.object({ line: z.number(), rule: z.string(), message: z.string() });
export type StyleIssue = z.infer<typeof styleIssueSchema>;

export const codeMetricsSchema = z
  .object({
    loc: z.number(),
    sloc: z.number(),
    commentLines: z.number(),
    maxNestingDepth: z.number(),
    functionCount: z.number(),
    longestFunctionLines: z.number(),
    styleIssues: z.array(styleIssueSchema),
  })
  .meta({ id: "CodeMetrics" });
export type CodeMetrics = z.infer<typeof codeMetricsSchema>;

export const submissionDetailSchema = z
  .object({
    id: z.string(),
    assignmentId: z.string(),
    student: studentRefSchema,
    language: languageSchema,
    sourceCode: z.string(),
    status: submissionStatusSchema,
    /** Verdict tổng: AC nếu mọi test AC; ngược lại verdict của test lỗi đầu tiên (CE ưu tiên). */
    verdict: verdictSchema.nullable(),
    passed: z.number(),
    total: z.number(),
    compileError: z.string().nullable(),
    errorMessage: z.string().nullable(),
    tests: z.array(testRunViewSchema),
    metrics: codeMetricsSchema.nullable(),
    /** Điểm + nhận xét AI (null nếu chưa chấm; SV không thấy khi đang chờ GV duyệt). */
    grade: gradeViewSchema.nullable(),
    createdAt: z.string(),
    judgedAt: z.string().nullable(),
  })
  .meta({ id: "SubmissionDetail" });
export type SubmissionDetail = z.infer<typeof submissionDetailSchema>;

/** GV: danh sách bài nộp của một bài tập (mới nhất trước). */
export const submissionListItemSchema = z
  .object({
    id: z.string(),
    student: studentRefSchema,
    language: languageSchema,
    status: submissionStatusSchema,
    verdict: verdictSchema.nullable(),
    passed: z.number(),
    total: z.number(),
    createdAt: z.string(),
    /** true nếu là lần nộp mới nhất của SV đó (bài được chấm). */
    isLatest: z.boolean(),
  })
  .meta({ id: "SubmissionListItem" });
export type SubmissionListItem = z.infer<typeof submissionListItemSchema>;

export const runResultSchema = z
  .object({
    compileError: z.string().nullable(),
    tests: z.array(testRunViewSchema),
  })
  .meta({ id: "RunResult" });
export type RunResult = z.infer<typeof runResultSchema>;

/** Tính verdict tổng từ danh sách verdict theo thứ tự test. */
export function overallVerdict(verdicts: Verdict[]): Verdict | null {
  if (verdicts.length === 0) return null;
  if (verdicts.includes("CE")) return "CE";
  return verdicts.find((v) => v !== "AC") ?? "AC";
}
