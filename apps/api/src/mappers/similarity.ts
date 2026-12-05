import type { GradebookRow, MatchedLines, RiskLevel, SimilarityResult } from "@code-arena/shared";
import type { SimilarityResultRow } from "../repositories";

/** similarity_results row -> Group 1.1 API shape (as fed to the AI). */
export function toSimilarityResult(r: SimilarityResultRow, studentId: string): SimilarityResult {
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

/** similarity_results row -> gradebook cell. */
export function toGradebookSimilarity(r: SimilarityResultRow): NonNullable<GradebookRow["similarity"]> {
  return {
    maxSimilarity: r.maxSimilarity,
    riskLevel: r.riskLevel as RiskLevel,
    reportUrl: r.reportUrl,
    matchedLines: (r.matchedLines as MatchedLines[] | null) ?? [],
    aiExplanation: r.aiExplanation,
  };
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
