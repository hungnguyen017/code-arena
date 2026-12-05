import { count, eq, inArray } from "drizzle-orm";
import { grades, gradingRuns } from "../db/schema";
import type { Executor } from "./db";

export type GradeRow = typeof grades.$inferSelect;
export type GradingRunRow = typeof gradingRuns.$inferSelect;
export type GradingRunValues = typeof gradingRuns.$inferInsert;
export type GradeValues = Omit<typeof grades.$inferInsert, "submissionId">;

/** grading_runs (one row per AI attempt) and grades (current score per submission). */
export function gradingRepository(db: Executor) {
  return {
    async findGrade(submissionId: string): Promise<{ grade: GradeRow; run: GradingRunRow } | undefined> {
      const [row] = await db
        .select({ grade: grades, run: gradingRuns })
        .from(grades)
        .innerJoin(gradingRuns, eq(gradingRuns.id, grades.gradingRunId))
        .where(eq(grades.submissionId, submissionId))
        .limit(1);
      return row;
    },

    async listGrades(submissionIds: string[]): Promise<{ grade: GradeRow; run: GradingRunRow }[]> {
      if (submissionIds.length === 0) return [];
      return db
        .select({ grade: grades, run: gradingRuns })
        .from(grades)
        .innerJoin(gradingRuns, eq(gradingRuns.id, grades.gradingRunId))
        .where(inArray(grades.submissionId, submissionIds));
    },

    async countGrades(submissionIds: string[]): Promise<number> {
      if (submissionIds.length === 0) return 0;
      const [row] = await db.select({ n: count() }).from(grades).where(inArray(grades.submissionId, submissionIds));
      return row?.n ?? 0;
    },

    /** Partial update; false if the submission has no grade. */
    async updateGrade(submissionId: string, values: Partial<GradeValues>): Promise<boolean> {
      const rows = await db
        .update(grades)
        .set(values)
        .where(eq(grades.submissionId, submissionId))
        .returning({ id: grades.submissionId });
      return rows.length > 0;
    },

    async upsertGrade(submissionId: string, values: GradeValues) {
      await db
        .insert(grades)
        .values({ submissionId, ...values })
        .onConflictDoUpdate({ target: grades.submissionId, set: values });
    },

    async insertRun(values: GradingRunValues): Promise<string> {
      const [row] = await db.insert(gradingRuns).values(values).returning({ id: gradingRuns.id });
      return row!.id;
    },
  };
}
