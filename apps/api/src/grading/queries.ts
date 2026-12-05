import {
  plagiarismSettingsSchema,
  type MatchedLines,
  type RiskLevel,
  type SettingsValues,
  type SimilarityResult,
} from "@code-arena/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { assignmentSettings, rubricCriteria, similarityResults, similarityScans, submissions, users } from "../db/schema";

/**
 * Bài nộp mới nhất (mọi trạng thái) của từng SV trong một bài tập.
 * Chấm điểm chỉ dùng các bài có status 'judged' — nếu bài mới nhất đang chạy/lỗi thì SV đó chưa được chấm
 * (không lùi về bài cũ hơn, để bảng điểm luôn khớp với bài nộp mới nhất).
 */
export async function latestSubmissions(db: Db, assignmentId: string) {
  return db
    .selectDistinctOn([submissions.studentId], {
      id: submissions.id,
      studentId: submissions.studentId,
      status: submissions.status,
      verdict: submissions.verdict,
      passed: submissions.passed,
      total: submissions.total,
      createdAt: submissions.createdAt,
      student: { id: users.id, name: users.name, email: users.email },
    })
    .from(submissions)
    .innerJoin(users, eq(users.id, submissions.studentId))
    .where(eq(submissions.assignmentId, assignmentId))
    .orderBy(submissions.studentId, desc(submissions.createdAt), desc(submissions.id));
}

export async function latestJudgedSubmissions(db: Db, assignmentId: string) {
  return (await latestSubmissions(db, assignmentId)).filter((s) => s.status === "judged");
}

export async function loadRubric(db: Db, assignmentId: string) {
  return db
    .select({
      key: rubricCriteria.key,
      name: rubricCriteria.name,
      description: rubricCriteria.description,
      maxPoints: rubricCriteria.maxPoints,
    })
    .from(rubricCriteria)
    .where(eq(rubricCriteria.assignmentId, assignmentId))
    .orderBy(asc(rubricCriteria.ord));
}

export async function latestScan(db: Db, assignmentId: string) {
  const [scan] = await db
    .select()
    .from(similarityScans)
    .where(eq(similarityScans.assignmentId, assignmentId))
    .orderBy(desc(similarityScans.requestedAt), desc(similarityScans.id))
    .limit(1);
  return scan ?? null;
}

export type PlagiarismRule = Pick<SettingsValues["plagiarism"], "riskLevels" | "minSimilarity">;

/** Luật gắn cờ: assignment_settings.plagiarism_rule (nếu hợp lệ) ghép lên Settings → plagiarism. */
export async function plagiarismRuleFor(
  db: Db,
  assignmentId: string,
  global: SettingsValues["plagiarism"],
): Promise<PlagiarismRule> {
  const row = await db.query.assignmentSettings.findFirst({ where: eq(assignmentSettings.assignmentId, assignmentId) });
  const parsed = plagiarismSettingsSchema.partial().safeParse(row?.plagiarismRule ?? {});
  const own = parsed.success ? parsed.data : {};
  return {
    riskLevels: own.riskLevels ?? global.riskLevels,
    minSimilarity: own.minSimilarity !== undefined ? own.minSimilarity : global.minSimilarity,
  };
}

type SimilarityRow = typeof similarityResults.$inferSelect;

/** Chuyển một dòng similarity_results về dạng API Nhóm 1.1. */
export function toSimilarityResult(r: SimilarityRow, studentId: string): SimilarityResult {
  return {
    submission_id: r.submissionId,
    student_id: studentId,
    max_similarity: r.maxSimilarity,
    matched_with_submission_id: r.matchedWithSubmissionId,
    matched_lines: (r.matchedLines as MatchedLines[] | null) ?? [],
    ai_explanation: r.aiExplanation ?? "",
    risk_level: r.riskLevel as RiskLevel,
    report_url: r.reportUrl ?? "",
  };
}

/** Kết quả trùng lặp của các bài nộp trong một lần quét (map theo submission id). */
export async function similarityByScan(db: Db, scanId: string, submissionIds: string[]) {
  if (submissionIds.length === 0) return new Map<string, SimilarityRow>();
  const rows = await db
    .select()
    .from(similarityResults)
    .where(and(eq(similarityResults.scanId, scanId), inArray(similarityResults.submissionId, submissionIds)));
  return new Map(rows.map((r) => [r.submissionId, r]));
}
