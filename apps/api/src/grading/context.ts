import { isPlagiarismFlagged, type CodeMetrics, type GradingContext, type SettingsValues } from "@code-arena/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { assignments, codeMetrics, similarityResults, similarityScans, submissions, testCases, testRuns } from "../db/schema";
import { parseSignature } from "../sandbox/function";
import { loadRubric, plagiarismRuleFor, toSimilarityResult } from "./queries";

export type SimilaritySource =
  /**
   * Kết quả của một lần quét cụ thể: batchId = similarity_scans.batch_id (một scan / ngôn ngữ, lấy scan 'done'
   * chứa bài nộp này). null = chấm không có dữ liệu trùng lặp.
   */
  | { batchId: string | null }
  /** Kết quả mới nhất có cho bài nộp này (tiện cho CLI thực nghiệm). */
  | "latest";

export class GradingContextError extends Error {}

/**
 * Dựng GradingContext cho một bài nộp từ DB (bài tập, rubric, mã nguồn, kết quả test, chỉ số code, trùng lặp).
 * Dùng chung cho workflow chấm chính thức và CLI thực nghiệm.
 */
export async function buildGradingContext(
  db: Db,
  submissionId: string,
  settings: { plagiarism: SettingsValues["plagiarism"] },
  similarity: SimilaritySource = "latest",
): Promise<GradingContext> {
  const sub = await db.query.submissions.findFirst({ where: eq(submissions.id, submissionId) });
  if (!sub) throw new GradingContextError(`submission ${submissionId} not found`);
  const assignment = await db.query.assignments.findFirst({ where: eq(assignments.id, sub.assignmentId) });
  if (!assignment) throw new GradingContextError(`assignment ${sub.assignmentId} not found`);

  const rubric = await loadRubric(db, assignment.id);

  const runs = await db
    .select({
      ord: testCases.ord,
      isSample: testCases.isSample,
      verdict: testRuns.verdict,
      timeMs: testRuns.timeMs,
      memoryKb: testRuns.memoryKb,
    })
    .from(testRuns)
    .innerJoin(testCases, eq(testCases.id, testRuns.testCaseId))
    .where(eq(testRuns.submissionId, submissionId))
    .orderBy(asc(testCases.ord));

  const m = await db.query.codeMetrics.findFirst({ where: eq(codeMetrics.submissionId, submissionId) });
  const metrics: CodeMetrics | null = m
    ? {
        loc: m.loc,
        sloc: m.sloc,
        commentLines: m.commentLines,
        maxNestingDepth: m.maxNestingDepth,
        functionCount: m.functionCount,
        longestFunctionLines: m.longestFunctionLines,
        styleIssues: (m.styleIssues as CodeMetrics["styleIssues"]) ?? [],
      }
    : null;

  let simRow: typeof similarityResults.$inferSelect | undefined;
  if (similarity === "latest") {
    const [row] = await db
      .select({ r: similarityResults })
      .from(similarityResults)
      .innerJoin(similarityScans, eq(similarityScans.id, similarityResults.scanId))
      .where(eq(similarityResults.submissionId, submissionId))
      .orderBy(desc(similarityScans.requestedAt), desc(similarityScans.id))
      .limit(1);
    simRow = row?.r;
  } else if (similarity.batchId) {
    const [row] = await db
      .select({ r: similarityResults })
      .from(similarityResults)
      .innerJoin(similarityScans, eq(similarityScans.id, similarityResults.scanId))
      .where(
        and(
          eq(similarityScans.batchId, similarity.batchId),
          eq(similarityScans.status, "done"),
          eq(similarityResults.submissionId, submissionId),
        ),
      )
      .limit(1);
    simRow = row?.r;
  }
  const sim = simRow ? toSimilarityResult(simRow, sub.studentId) : null;
  const rule = await plagiarismRuleFor(db, assignment.id, settings.plagiarism);

  return {
    assignment: {
      code: assignment.code,
      title: assignment.title,
      statementMd: assignment.statementMd,
      // Ngôn ngữ của bài nộp (bài tập có thể cho chọn nhiều ngôn ngữ).
      language: sub.language,
      referenceSolution: assignment.referenceSolution,
      signature: parseSignature(assignment.signature),
    },
    rubric,
    submission: { id: sub.id, sourceCode: sub.sourceCode },
    tests: { passed: sub.passed, total: sub.total, compileError: sub.compileError, runs },
    metrics,
    similarity: sim,
    flagged: isPlagiarismFlagged(sim, rule),
    vivaQuestionCount: settings.plagiarism.vivaQuestionCount,
  };
}
