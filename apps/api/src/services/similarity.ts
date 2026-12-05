import type { SimilarityScanResponse } from "@code-arena/shared";
import { isUuid } from "../lib/uuid";
import type { Repositories } from "../repositories";

export type SimilarityService = ReturnType<typeof createSimilarityService>;

export function createSimilarityService(repos: Repositories) {
  return {
    /**
     * Saves a Group 1.1 'done' scan result (idempotent: replaces the scan's results).
     * Skips unknown submission_ids (not part of the assignment). Returns the number of rows saved.
     */
    async saveDoneScan(scan: { id: string; assignmentId: string }, res: SimilarityScanResponse): Promise<number> {
      const results = res.results ?? [];
      const ids = [...new Set(results.map((r) => r.submission_id))].filter(isUuid);
      const known = await repos.submissions.filterIdsInAssignment(scan.assignmentId, ids);
      const rows = results
        .filter((r) => known.has(r.submission_id))
        .map((r) => ({
          submissionId: r.submission_id,
          maxSimilarity: r.max_similarity,
          matchedWithSubmissionId: r.matched_with_submission_id,
          matchedLines: r.matched_lines,
          aiExplanation: r.ai_explanation,
          riskLevel: r.risk_level,
          reportUrl: r.report_url || null,
        }));
      // Duplicate submission_id in the same response: keep the last row.
      const unique = [...new Map(rows.map((r) => [r.submissionId, r])).values()];
      await repos.similarity.saveDoneScan(scan.id, unique, res);
      return unique.length;
    },
  };
}
