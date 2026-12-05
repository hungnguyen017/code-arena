import { z } from "zod";
import { languageSchema, studentRefSchema, submissionStatusSchema, verdictSchema, type Language, type Verdict } from "./common";
import { gradeViewSchema } from "./grading";
import { functionSignatureSchema, normalizeTestCase } from "./signature";
import { parseTemplate } from "./starter";

export { languageSchema, submissionStatusSchema, verdictSchema };
export type { Language, SubmissionStatus, Verdict } from "./common";

/**
 * API contract for assignments, submissions, test run results and code metrics.
 * The backend validates bodies with the *Input schemas; the frontend uses the *Response types.
 */

// ---------- Input (request body) ----------

/** Test case: input = JSON array of arguments (e.g. `[1, 2]`), expectedOutput = JSON return value (e.g. `3`). See signature.ts. */
export const testCaseInputSchema = z.object({
  /** With id = update existing test; without = add new. Existing tests missing from the list = deleted. */
  id: z.uuid().optional(),
  input: z.string().max(1_000_000),
  expectedOutput: z.string().max(64_000),
  isSample: z.boolean(),
  note: z.string().max(200).nullable().optional(),
});
export type TestCaseInput = z.infer<typeof testCaseInputSchema>;

/**
 * One descriptive level of a rubric criterion (e.g. 1 → "Sai hầu hết test", 5 → "Đúng mọi test, kể cả biên").
 * Display only: shown to students/teachers and passed to the AI as guidance; nobody grades "per level".
 */
export const rubricLevelSchema = z
  .object({
    points: z.number().min(0).max(10),
    description: z.string().min(1).max(500),
  })
  .meta({ id: "RubricLevel" });
export type RubricLevel = z.infer<typeof rubricLevelSchema>;

export const rubricCriterionInputSchema = z
  .object({
    id: z.uuid().optional(),
    key: z.string().regex(/^[a-z][a-z0-9_]*$/, "chỉ gồm a-z, 0-9, _"),
    name: z.string().min(1).max(100),
    description: z.string().max(1000),
    maxPoints: z.number().positive().max(10),
    /** Optional level descriptions, sorted by points ascending; empty = none. */
    levels: z.array(rubricLevelSchema).max(10).default([]),
  })
  .refine((c) => c.levels.every((l) => l.points <= c.maxPoints + 1e-9), {
    message: "Điểm của mức không được vượt quá điểm tối đa của tiêu chí",
    path: ["levels"],
  })
  .refine((c) => new Set(c.levels.map((l) => l.points)).size === c.levels.length, {
    message: "Các mức bị trùng điểm",
    path: ["levels"],
  });
export type RubricCriterionInput = z.infer<typeof rubricCriterionInputSchema>;

export const RUBRIC_TOTAL = 10;

export const assignmentInputSchema = z
  .object({
    code: z.string().min(1).max(20),
    title: z.string().min(1).max(200),
    statementMd: z.string().min(1),
    /** Languages students may choose when solving (both by default). */
    languages: z.array(languageSchema).min(1).refine((l) => new Set(l).size === l.length, "trùng ngôn ngữ"),
    /** Function signature students must write; the system calls the function with each test. */
    signature: functionSignatureSchema,
    referenceSolution: z.string().nullable(),
    timeLimitMs: z.int().min(100).max(30_000),
    memoryLimitMb: z.int().min(16).max(512),
    /** ISO 8601 or null (no deadline). */
    deadlineAt: z.iso.datetime({ offset: true }).nullable(),
    testCases: z.array(testCaseInputSchema).min(1).max(32),
    rubric: z.array(rubricCriterionInputSchema).min(1).max(10),
    /**
     * Optional teacher starter code per language, with editable regions marked by `@student-begin` / `@student-end`
     * (see starter.ts). Languages without an entry use the generated template and the whole file is editable.
     */
    starterCode: z.partialRecord(languageSchema, z.string().max(50_000)).default({}),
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
    for (const [lang, template] of Object.entries(a.starterCode)) {
      if (!a.languages.includes(lang as Language)) {
        ctx.addIssue({ code: "custom", message: `Khung code cho ngôn ngữ không được chọn: ${lang}`, path: ["starterCode", lang] });
        continue;
      }
      const r = parseTemplate(template ?? "");
      if (!r.ok) ctx.addIssue({ code: "custom", message: `Khung code ${lang}: ${r.error}`, path: ["starterCode", lang] });
    }
    a.testCases.forEach((t, i) => {
      const r = normalizeTestCase(a.signature, t.input, t.expectedOutput);
      if (!r.ok) ctx.addIssue({ code: "custom", message: `Test ${i + 1}: ${r.error}`, path: ["testCases", i] });
    });
  });
export type AssignmentInput = z.infer<typeof assignmentInputSchema>;

export const submitInputSchema = z.object({ language: languageSchema, sourceCode: z.string().min(1).max(100_000) });
export type SubmitInput = z.infer<typeof submitInputSchema>;

/** "Trial run": run against sample tests, not saved. */
export const runInputSchema = z.object({ language: languageSchema, sourceCode: z.string().min(1).max(100_000) });
export type RunInput = z.infer<typeof runInputSchema>;

// ---------- Response ----------
// Response schemas are only used for OpenAPI docs (not validated at runtime); type = z.infer.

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
    /** Level descriptions, sorted by points ascending (may be empty). */
    levels: z.array(rubricLevelSchema),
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
    /** Teacher: number of students who submitted. Student: number of own submissions. */
    submissionCount: z.number(),
    /** Student only: status of own latest submission. */
    myLatest: z.object({ id: z.string(), status: submissionStatusSchema, verdict: verdictSchema.nullable() }).nullable(),
  })
  .meta({ id: "AssignmentSummary" });
export type AssignmentSummary = z.infer<typeof assignmentSummarySchema>;

/** Teacher sees everything; student: referenceSolution = null, testCases only include sample tests. */
export const assignmentDetailSchema = z
  .object({
    id: z.string(),
    code: z.string(),
    title: z.string(),
    /** Only the problem description + constraints; no code (examples are shown from sample tests). */
    statementMd: z.string(),
    languages: z.array(languageSchema),
    /** null = legacy stdin/stdout assignment (can no longer be graded). Template code = templateFor(signature, language). */
    signature: functionSignatureSchema.nullable(),
    referenceSolution: z.string().nullable(),
    timeLimitMs: z.number(),
    memoryLimitMb: z.number(),
    deadlineAt: z.string().nullable(),
    gradingStatus: gradingStatusSchema,
    testCases: z.array(testCaseSchema),
    hiddenTestCount: z.number(),
    rubric: z.array(rubricCriterionSchema),
    /** Teacher starter templates with editable regions, per language (empty object = generated templates). */
    starterCode: z.partialRecord(languageSchema, z.string()),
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
    /** Only present for sample tests (student) or all tests (teacher). */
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

/** 1-based inclusive line range (see starter.ts LineRange); `from > to` = empty region. */
export const lineRangeSchema = z.object({ from: z.int(), to: z.int() }).meta({ id: "LineRange" });

export const submissionDetailSchema = z
  .object({
    id: z.string(),
    assignmentId: z.string(),
    student: studentRefSchema,
    language: languageSchema,
    sourceCode: z.string(),
    /** Lines the student wrote (editable regions of the teacher starter code); null = whole file is the student's. */
    editableRanges: z.array(lineRangeSchema).nullable(),
    status: submissionStatusSchema,
    /** Overall verdict: AC if every test is AC; otherwise the verdict of the first failing test (CE takes priority). */
    verdict: verdictSchema.nullable(),
    passed: z.number(),
    total: z.number(),
    compileError: z.string().nullable(),
    errorMessage: z.string().nullable(),
    tests: z.array(testRunViewSchema),
    metrics: codeMetricsSchema.nullable(),
    /** AI score + feedback (null if not yet graded; hidden from students while awaiting teacher review). */
    grade: gradeViewSchema.nullable(),
    createdAt: z.string(),
    judgedAt: z.string().nullable(),
  })
  .meta({ id: "SubmissionDetail" });
export type SubmissionDetail = z.infer<typeof submissionDetailSchema>;

/** Teacher: submission list of an assignment (newest first). */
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
    /** true if this is that student's latest submission (the one that is graded). */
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

/** Compute the overall verdict from the verdict list in test order. */
export function overallVerdict(verdicts: Verdict[]): Verdict | null {
  if (verdicts.length === 0) return null;
  if (verdicts.includes("CE")) return "CE";
  return verdicts.find((v) => v !== "AC") ?? "AC";
}
