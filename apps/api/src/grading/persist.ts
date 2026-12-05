import type { GradingPlan, PromptVersion, SimilarityScanResponse } from "@code-arena/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { GradeResult } from "../ai";
import type { Db } from "../db/client";
import { grades, gradingRuns, similarityResults, similarityScans, submissions } from "../db/schema";

/**
 * Lưu kết quả quét 'done' của Nhóm 1.1 (idempotent: ghi đè theo (scan, submission)).
 * Bỏ qua submission_id lạ (không thuộc bài tập). Trả về số dòng đã lưu.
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
  // Trùng submission_id trong cùng response → giữ dòng cuối.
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
 * Ghi một lần chấm vào grading_runs (luôn ghi, kể cả khi thất bại) và — nếu có output — cập nhật grades.
 *
 * Khi lỗi: output = null, total_score = null, self_check_log có thêm phần tử `{ error }` ở cuối
 * (output có thể vẫn có kèm error khi self-check còn sai sau khi hết lượt → vẫn lưu điểm, chờ GV duyệt).
 * plagiarism_flag trong output được đặt bằng `flagged` (luật của code quyết định; plan A/B không thấy dữ liệu Nhóm 1.1).
 *
 * Chấm lại: grades bị thay bằng điểm AI mới (review_status tính lại, teacher_score xoá),
 * chỉ giữ teacher_note của GV.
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
