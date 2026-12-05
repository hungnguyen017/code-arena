import type { GradeView, GradingOutput, ReviewStatus } from "@code-arena/shared";
import { eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { grades, gradingRuns } from "../db/schema";

type GradeRow = typeof grades.$inferSelect;
type RunRow = typeof gradingRuns.$inferSelect;
export type RubricLite = { key: string; name: string; maxPoints: number }[];

/** GradeView từ dòng grades + grading_runs. forTeacher=false → bỏ vivaQuestions và run. */
export function buildGradeView(grade: GradeRow, run: RunRow, rubric: RubricLite, forTeacher: boolean): GradeView | null {
  const out = run.output as GradingOutput | null;
  if (!out) return null;
  const names = new Map(rubric.map((r) => [r.key, r.name]));
  const view: GradeView = {
    gradingRunId: run.id,
    aiTotalScore: grade.totalScore,
    finalScore: grade.teacherScore ?? grade.totalScore,
    maxScore: rubric.reduce((s, r) => s + r.maxPoints, 0),
    reviewStatus: grade.reviewStatus as ReviewStatus,
    teacherNote: grade.teacherNote,
    criteria: out.criteria.map((c) => ({
      key: c.key,
      name: names.get(c.key) ?? c.key,
      score: c.score,
      maxScore: c.max_score,
      reasoning: c.reasoning,
    })),
    feedback: out.feedback_for_student,
    plagiarismFlag: out.plagiarism_flag,
    gradedAt: run.createdAt.toISOString(),
  };
  if (forTeacher) {
    view.vivaQuestions = out.viva_questions;
    view.run = {
      plan: run.plan,
      promptVersion: run.promptVersion,
      model: run.model,
      attempts: run.attempts,
      latencyMs: run.latencyMs,
    };
  }
  return view;
}

/** GradeView (dạng GV) cho nhiều bài nộp, map theo submission id. */
export async function loadGradeViews(db: Db, submissionIds: string[], rubric: RubricLite) {
  const map = new Map<string, GradeView>();
  if (submissionIds.length === 0) return map;
  const rows = await db
    .select({ grade: grades, run: gradingRuns })
    .from(grades)
    .innerJoin(gradingRuns, eq(gradingRuns.id, grades.gradingRunId))
    .where(inArray(grades.submissionId, submissionIds));
  for (const { grade, run } of rows) {
    const v = buildGradeView(grade, run, rubric, true);
    if (v) map.set(grade.submissionId, v);
  }
  return map;
}

/** GradeView cho trang chi tiết bài nộp theo vai trò. SV: null khi đang chờ GV duyệt. */
export async function gradeViewForViewer(
  db: Db,
  submissionId: string,
  rubric: RubricLite,
  isTeacher: boolean,
): Promise<GradeView | null> {
  const [row] = await db
    .select({ grade: grades, run: gradingRuns })
    .from(grades)
    .innerJoin(gradingRuns, eq(gradingRuns.id, grades.gradingRunId))
    .where(eq(grades.submissionId, submissionId))
    .limit(1);
  if (!row) return null;
  if (!isTeacher && row.grade.reviewStatus === "pending_review") return null;
  return buildGradeView(row.grade, row.run, rubric, isTeacher);
}
