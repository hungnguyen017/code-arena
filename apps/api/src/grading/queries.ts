import {
  plagiarismSettingsSchema,
  type MatchedLines,
  type RiskLevel,
  type SettingsValues,
  type SimilarityResult,
  type RubricLevel,
} from "@code-arena/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { assignmentSettings, rubricCriteria, similarityResults, similarityScans, submissions, users } from "../db/schema";

/**
 * Latest submission (any status) of each student in an assignment.
 * Grading only uses submissions with status 'judged'. If the latest one is running/failed, that student is not graded yet
 * (no fallback to older submissions, so the gradebook always matches the latest submission).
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
  const rows = await db
    .select({
      key: rubricCriteria.key,
      name: rubricCriteria.name,
      description: rubricCriteria.description,
      maxPoints: rubricCriteria.maxPoints,
      levels: rubricCriteria.levels,
    })
    .from(rubricCriteria)
    .where(eq(rubricCriteria.assignmentId, assignmentId))
    .orderBy(asc(rubricCriteria.ord));
  return rows.map((r) => ({ ...r, levels: (r.levels as RubricLevel[] | null) ?? [] }));
}

/**
 * Scans of the most recent scan run (one scan per language, sharing batch_id). Empty if never scanned.
 */
export async function latestScanBatch(db: Db, assignmentId: string) {
  const [last] = await db
    .select({ batchId: similarityScans.batchId })
    .from(similarityScans)
    .where(eq(similarityScans.assignmentId, assignmentId))
    .orderBy(desc(similarityScans.requestedAt), desc(similarityScans.id))
    .limit(1);
  if (!last) return [];
  return db
    .select()
    .from(similarityScans)
    .where(and(eq(similarityScans.assignmentId, assignmentId), eq(similarityScans.batchId, last.batchId)))
    .orderBy(asc(similarityScans.language));
}

const SCAN_STATUS_RANK: Record<string, number> = { failed: 4, timeout: 3, processing: 2, done: 1 };

/**
 * Summarizes multiple scans (one run, several languages) into one status:
 * status = worst (failed > timeout > processing > done), requestedAt = earliest,
 * completedAt = latest (null if any scan is unfinished).
 */
export function summarizeScans(scans: { status: string; requestedAt: Date; completedAt: Date | null }[]) {
  if (scans.length === 0) return null;
  const status = scans.reduce((w, s) => ((SCAN_STATUS_RANK[s.status] ?? 5) > (SCAN_STATUS_RANK[w] ?? 5) ? s.status : w), scans[0]!.status);
  const requestedAt = new Date(Math.min(...scans.map((s) => s.requestedAt.getTime())));
  const completedAt = scans.every((s) => s.completedAt)
    ? new Date(Math.max(...scans.map((s) => s.completedAt!.getTime())))
    : null;
  return { status, requestedAt: requestedAt.toISOString(), completedAt: completedAt?.toISOString() ?? null };
}

export type PlagiarismRule = Pick<SettingsValues["plagiarism"], "riskLevels" | "minSimilarity">;

/** Flag rule: assignment_settings.plagiarism_rule (if valid) merged over Settings -> plagiarism. */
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

/** Converts a similarity_results row to the Group 1.1 API shape. */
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

/** Similarity results of submissions in the given scans (e.g. one run, one scan per language; mapped by submission id). */
export async function similarityByScans(db: Db, scanIds: string[], submissionIds: string[]) {
  if (submissionIds.length === 0 || scanIds.length === 0) return new Map<string, SimilarityRow>();
  const rows = await db
    .select()
    .from(similarityResults)
    .where(and(inArray(similarityResults.scanId, scanIds), inArray(similarityResults.submissionId, submissionIds)));
  return new Map(rows.map((r) => [r.submissionId, r]));
}
