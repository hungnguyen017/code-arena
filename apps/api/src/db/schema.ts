import { sql } from "drizzle-orm";
import {
  boolean,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const roleEnum = pgEnum("role", ["teacher", "student"]);
export const languageEnum = pgEnum("language", ["cpp", "python"]);
export const oauthProviderEnum = pgEnum("oauth_provider", ["google", "github"]); // github: giá trị cũ, không còn dùng
export const gradingStatusEnum = pgEnum("grading_status", ["open", "grading", "graded"]);
export const submissionStatusEnum = pgEnum("submission_status", ["queued", "running", "judged", "error"]);
export const verdictEnum = pgEnum("verdict", ["AC", "WA", "TLE", "MLE", "RE", "CE"]);
export const planEnum = pgEnum("grading_plan", ["A", "B", "C"]);
export const reviewStatusEnum = pgEnum("review_status", ["auto", "pending_review", "approved", "overridden"]);

// ---------- Tài khoản ----------

export const users = pgTable("users", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  avatarUrl: text("avatar_url"),
  role: roleEnum("role").notNull().default("student"),
  createdAt: createdAt(),
});

export const oauthAccounts = pgTable(
  "oauth_accounts",
  {
    provider: oauthProviderEnum("provider").notNull(),
    providerUserId: text("provider_user_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.providerUserId] })],
);

export const sessions = pgTable("sessions", {
  // sha256(token) dạng hex — token gốc chỉ nằm trong cookie.
  id: text("id").primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  isSecret: boolean("is_secret").notNull().default(false),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Bài tập ----------

export const assignments = pgTable("assignments", {
  id: id(),
  code: text("code").notNull().unique(),
  title: text("title").notNull(),
  statementMd: text("statement_md").notNull(),
  /** Ngôn ngữ SV được chọn (mỗi bài nộp mang ngôn ngữ riêng). Code khung = templateFor(signature, language). */
  languages: languageEnum("languages").array().notNull(),
  /** FunctionSignature (packages/shared/src/signature.ts). Null = bài cũ kiểu stdin/stdout (không còn hỗ trợ). */
  signature: jsonb("signature"),
  referenceSolution: text("reference_solution"),
  timeLimitMs: integer("time_limit_ms").notNull().default(2000),
  memoryLimitMb: integer("memory_limit_mb").notNull().default(256),
  deadlineAt: timestamp("deadline_at", { withTimezone: true }),
  gradingStatus: gradingStatusEnum("grading_status").notNull().default("open"),
  /** Bài tập thuộc bộ dữ liệu thực nghiệm: ẩn với SV, không chấm chính thức. */
  isDataset: boolean("is_dataset").notNull().default(false),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: createdAt(),
});

export const assignmentSettings = pgTable("assignment_settings", {
  assignmentId: uuid("assignment_id")
    .primaryKey()
    .references(() => assignments.id, { onDelete: "cascade" }),
  plagiarismRule: jsonb("plagiarism_rule"),
});

export const testCases = pgTable("test_cases", {
  id: id(),
  assignmentId: uuid("assignment_id")
    .notNull()
    .references(() => assignments.id, { onDelete: "cascade" }),
  ord: integer("ord").notNull(),
  input: text("input").notNull(),
  expectedOutput: text("expected_output").notNull(),
  isSample: boolean("is_sample").notNull().default(false),
  note: text("note"),
});

export const rubricCriteria = pgTable("rubric_criteria", {
  id: id(),
  assignmentId: uuid("assignment_id")
    .notNull()
    .references(() => assignments.id, { onDelete: "cascade" }),
  ord: integer("ord").notNull(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  maxPoints: real("max_points").notNull(),
});

// ---------- Bài nộp & chạy test ----------

export const submissions = pgTable("submissions", {
  id: id(),
  assignmentId: uuid("assignment_id")
    .notNull()
    .references(() => assignments.id, { onDelete: "cascade" }),
  studentId: uuid("student_id")
    .notNull()
    .references(() => users.id),
  language: languageEnum("language").notNull(),
  sourceCode: text("source_code").notNull(),
  status: submissionStatusEnum("status").notNull().default("queued"),
  // Tóm tắt kết quả chạy test (ghi bởi workflow JudgeSubmission) để liệt kê nhanh.
  verdict: verdictEnum("verdict"),
  passed: integer("passed").notNull().default(0),
  total: integer("total").notNull().default(0),
  compileError: text("compile_error"),
  /** Lỗi hệ thống (sandbox/cấu hình) — không phải lỗi bài làm. */
  errorMessage: text("error_message"),
  judgedAt: timestamp("judged_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const testRuns = pgTable("test_runs", {
  id: id(),
  submissionId: uuid("submission_id")
    .notNull()
    .references(() => submissions.id, { onDelete: "cascade" }),
  testCaseId: uuid("test_case_id")
    .notNull()
    .references(() => testCases.id, { onDelete: "cascade" }),
  verdict: verdictEnum("verdict").notNull(),
  timeMs: integer("time_ms"),
  memoryKb: integer("memory_kb"),
  stdoutExcerpt: text("stdout_excerpt"),
  stderrExcerpt: text("stderr_excerpt"),
});

export const codeMetrics = pgTable("code_metrics", {
  submissionId: uuid("submission_id")
    .primaryKey()
    .references(() => submissions.id, { onDelete: "cascade" }),
  loc: integer("loc").notNull(),
  sloc: integer("sloc").notNull(),
  commentLines: integer("comment_lines").notNull(),
  maxNestingDepth: integer("max_nesting_depth").notNull(),
  functionCount: integer("function_count").notNull(),
  longestFunctionLines: integer("longest_function_lines").notNull(),
  styleIssues: jsonb("style_issues").notNull().default(sql`'[]'::jsonb`),
});

// ---------- Nhóm 1.1 ----------

export const similarityScans = pgTable("similarity_scans", {
  id: id(),
  assignmentId: uuid("assignment_id")
    .notNull()
    .references(() => assignments.id, { onDelete: "cascade" }),
  /**
   * Một lần quét (workflow chấm/quét) tạo một scan cho mỗi ngôn ngữ (API Nhóm 1.1 nhận một ngôn ngữ / scan);
   * các scan cùng lần quét có chung batch_id.
   */
  batchId: uuid("batch_id").notNull(),
  /** Ngôn ngữ của các bài nộp trong scan này. */
  language: languageEnum("language").notNull(),
  externalScanId: text("external_scan_id"),
  status: text("status").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  raw: jsonb("raw"),
});

export const similarityResults = pgTable(
  "similarity_results",
  {
    id: id(),
    scanId: uuid("scan_id")
      .notNull()
      .references(() => similarityScans.id, { onDelete: "cascade" }),
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    maxSimilarity: real("max_similarity").notNull(),
    matchedWithSubmissionId: text("matched_with_submission_id"),
    matchedLines: jsonb("matched_lines").notNull().default(sql`'[]'::jsonb`),
    aiExplanation: text("ai_explanation"),
    riskLevel: text("risk_level").notNull(),
    reportUrl: text("report_url"),
  },
  (t) => [uniqueIndex("similarity_results_scan_submission").on(t.scanId, t.submissionId)],
);

/** Dữ liệu của Mock 1.1 (giả lập API Nhóm 1.1 khi họ chưa sẵn sàng). */
export const mockSimilarityScans = pgTable("mock_similarity_scans", {
  id: text("id").primaryKey(),
  request: jsonb("request").notNull(),
  /** Kết quả tính sẵn lúc tạo scan; GET trả "processing" cho tới khi readyAt. */
  results: jsonb("results").notNull(),
  readyAt: timestamp("ready_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
});

// ---------- Chấm điểm ----------

/** Metadata của bài nộp trong bộ dữ liệu thực nghiệm. Điểm chuẩn ở ground_truth_scores. */
export const datasetItems = pgTable("dataset_items", {
  submissionId: uuid("submission_id")
    .primaryKey()
    .references(() => submissions.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  category: text("category"),
  inConsistencySet: boolean("in_consistency_set").notNull().default(false),
});

/** Một lượt thực nghiệm (nhiều phương án × lần lặp × bài). */
export const experiments = pgTable("experiments", {
  id: id(),
  name: text("name").notNull(),
  kind: text("kind").notNull(), // accuracy | consistency
  plans: jsonb("plans").notNull(), // ["A","B","C"]
  repeats: integer("repeats").notNull().default(1),
  model: text("model").notNull(),
  submissionIds: jsonb("submission_ids").notNull(), // uuid[] đã chốt lúc tạo
  status: text("status").notNull().default("queued"), // ExperimentStatus
  plannedRuns: integer("planned_runs").notNull(),
  resumeAt: timestamp("resume_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const experimentRuns = pgTable("experiment_runs", {
  id: id(),
  experimentId: uuid("experiment_id").references(() => experiments.id, { onDelete: "cascade" }),
  plan: planEnum("plan").notNull(),
  promptVersion: text("prompt_version").notNull(),
  repeatIndex: integer("repeat_index").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
});

export const gradingRuns = pgTable("grading_runs", {
  id: id(),
  submissionId: uuid("submission_id")
    .notNull()
    .references(() => submissions.id, { onDelete: "cascade" }),
  plan: planEnum("plan").notNull(),
  promptVersion: text("prompt_version").notNull(),
  model: text("model").notNull(),
  attempts: integer("attempts").notNull().default(1),
  selfCheckLog: jsonb("self_check_log").notNull().default(sql`'[]'::jsonb`),
  output: jsonb("output"),
  totalScore: real("total_score"),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  latencyMs: integer("latency_ms"),
  experimentRunId: uuid("experiment_run_id").references(() => experimentRuns.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const grades = pgTable("grades", {
  submissionId: uuid("submission_id")
    .primaryKey()
    .references(() => submissions.id, { onDelete: "cascade" }),
  gradingRunId: uuid("grading_run_id")
    .notNull()
    .references(() => gradingRuns.id),
  totalScore: real("total_score").notNull(),
  reviewStatus: reviewStatusEnum("review_status").notNull().default("auto"),
  teacherScore: real("teacher_score"),
  teacherNote: text("teacher_note"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const groundTruthScores = pgTable(
  "ground_truth_scores",
  {
    submissionId: uuid("submission_id")
      .notNull()
      .references(() => submissions.id, { onDelete: "cascade" }),
    criterionId: uuid("criterion_id")
      .notNull()
      .references(() => rubricCriteria.id, { onDelete: "cascade" }),
    points: real("points").notNull(),
  },
  (t) => [primaryKey({ columns: [t.submissionId, t.criterionId] })],
);
