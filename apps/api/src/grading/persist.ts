import type { GradingPlan, PromptVersion, SimilarityScanResponse } from "@code-arena/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { GradeResult } from "../ai";
import type { Db } from "../db/client";
import { grades, gradingRuns, similarityResults, similarityScans, submissions } from "../db/schema";

/**
 * Saves the Group 1.1 'done' scan result (idempotent: overwrites by (scan, submission)).
 * Skips unknown submission_ids (not part of the assignment). Returns the number of rows saved.
 */
export async function saveSimilarityResults(
  db: Db,
  scan: { id: string; assignmentId: string },
  res: SimilarityScanResponse,
): Promise<number> {
  const results = res.results ?? [];
  const ids = [...new Set(results.map((r) => r.submission_id))].filter((s) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s),
  );
  const known = ids.length
    ? new Set(
        (
          await db
            .select({ id: submissions.id })
            .from(submissions)
            .where(and(eq(submissions.assignmentId, scan.assignmentId), inArray(submissions.id, ids)))
        ).map((r) => r.id),
      )
    : new Set<string>();
  const rows = results
    .filter((r) => known.has(r.submission_id))
    .map((r) => ({
      scanId: scan.id,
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

  await db.transaction(async (tx) => {
    await tx.delete(similarityResults).where(eq(similarityResults.scanId, scan.id));
    if (unique.length) await tx.insert(similarityResults).values(unique);
    await tx
      .update(similarityScans)
      .set({ status: "done", completedAt: sql`now()`, raw: res })
      .where(eq(similarityScans.id, scan.id));
  });
  return unique.length;
}

export type RunMeta = { plan: GradingPlan; promptVersion: PromptVersion; model: string };

/**
 * Records one grading run in grading_runs (always, even on failure) and, if there is output, updates grades.
 *
 * On error: output = null, total_score = null, self_check_log gets a trailing `{ error }` element
 * (output may still accompany an error when self-check is still wrong after running out of turns: the score is saved, awaiting teacher approval).
 * plagiarism_flag in the output is set from `flagged` (decided by code rules; plans A/B do not see Group 1.1 data).
 *
 * Regrade: grades are replaced with the new AI score (review_status recomputed, teacher_score cleared),
 * keeping only the teacher's teacher_note.
 */
export async function recordGrading(
  db: Db,
  submissionId: string,
  meta: RunMeta,
  result: GradeResult,
  flagged: boolean,
): Promise<{ runId: string; graded: boolean; reviewStatus: string | null }> {
  const log: unknown[] = [...result.selfCheckLog];
  const output = result.output ? { ...result.output, plagiarism_flag: flagged } : null;
  if (result.error) log.push({ error: result.error });
  return db.transaction(async (tx) => {
    const [run] = await tx
      .insert(gradingRuns)
      .values({
        submissionId,
        plan: meta.plan,
        promptVersion: meta.promptVersion,
        model: meta.model || "(unset)",
        attempts: result.attempts,
        selfCheckLog: log,
        output,
        totalScore: output?.total_score ?? null,
        promptTokens: result.promptTokens,
        completionTokens: result.completionTokens,
        latencyMs: result.latencyMs,
      })
      .returning({ id: gradingRuns.id });
    const runId = run!.id;
    if (!output) return { runId, graded: false, reviewStatus: null };

    const reviewStatus = flagged || result.selfCheckFailed ? "pending_review" : "auto";
    const values = {
      gradingRunId: runId,
      totalScore: output.total_score,
      reviewStatus,
      teacherScore: null,
      updatedAt: new Date(),
    } as const;
    await tx
      .insert(grades)
      .values({ submissionId, ...values })
      .onConflictDoUpdate({ target: grades.submissionId, set: values });
    return { runId, graded: true, reviewStatus };
  });
}
