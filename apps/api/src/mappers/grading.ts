import type { GradeView, GradingOutput, ReviewStatus } from "@code-arena/shared";
import type { GradeRow, GradingRunRow } from "../repositories";

export type RubricLite = { key: string; name: string; maxPoints: number }[];

/** GradeView from grades + grading_runs rows. forTeacher=false drops vivaQuestions and run. */
export function toGradeView(grade: GradeRow, run: GradingRunRow, rubric: RubricLite, forTeacher: boolean): GradeView | null {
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
