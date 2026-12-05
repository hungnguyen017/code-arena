import type { CodeMetrics, LineRange, GradeView, SubmissionDetail, SubmissionListItem, TestRunView } from "@code-arena/shared";
import type { CodeMetricsRow, StudentRef, SubmissionRow, TestCaseRow, TestRunRow } from "../repositories";

export function toCodeMetrics(m: CodeMetricsRow | undefined): CodeMetrics | null {
  if (!m) return null;
  return {
    loc: m.loc,
    sloc: m.sloc,
    commentLines: m.commentLines,
    maxNestingDepth: m.maxNestingDepth,
    functionCount: m.functionCount,
    longestFunctionLines: m.longestFunctionLines,
    styleIssues: (m.styleIssues as CodeMetrics["styleIssues"]) ?? [],
  };
}

/** Test result; I/O is only included when `showIo` (teacher, or a sample test). */
export function toTestRunView(run: TestRunRow, tc: TestCaseRow, showIo: boolean): TestRunView {
  const view: TestRunView = {
    testCaseId: tc.id,
    ord: tc.ord,
    isSample: tc.isSample,
    verdict: run.verdict,
    timeMs: run.timeMs,
    memoryKb: run.memoryKb,
  };
  if (showIo) {
    view.input = tc.input;
    view.expectedOutput = tc.expectedOutput;
    view.stdout = run.stdoutExcerpt ?? "";
    view.stderr = run.stderrExcerpt ?? "";
  }
  return view;
}

export function toSubmissionDetail(
  sub: SubmissionRow,
  student: StudentRef,
  tests: TestRunView[],
  metrics: CodeMetrics | null,
  grade: GradeView | null,
): SubmissionDetail {
  return {
    grade,
    id: sub.id,
    assignmentId: sub.assignmentId,
    student,
    language: sub.language,
    sourceCode: sub.sourceCode,
    editableRanges: (sub.editableRanges as LineRange[] | null) ?? null,
    status: sub.status,
    verdict: sub.verdict,
    passed: sub.passed,
    total: sub.total,
    compileError: sub.compileError,
    errorMessage: sub.errorMessage,
    tests,
    metrics,
    createdAt: sub.createdAt.toISOString(),
    judgedAt: sub.judgedAt ? sub.judgedAt.toISOString() : null,
  };
}

export function toSubmissionListItem(
  r: Pick<SubmissionRow, "id" | "language" | "status" | "verdict" | "passed" | "total" | "createdAt"> & { student: StudentRef },
  isLatest: boolean,
): SubmissionListItem {
  return {
    id: r.id,
    student: r.student,
    language: r.language,
    status: r.status,
    verdict: r.verdict,
    passed: r.passed,
    total: r.total,
    createdAt: r.createdAt.toISOString(),
    isLatest,
  };
}
