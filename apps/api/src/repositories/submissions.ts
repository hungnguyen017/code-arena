import { and, asc, count, countDistinct, desc, eq, inArray } from "drizzle-orm";
import { codeMetrics, submissions, testCases, testRuns, users } from "../db/schema";
import type { Executor } from "./db";

export type SubmissionRow = typeof submissions.$inferSelect;
export type SubmissionValues = typeof submissions.$inferInsert;
export type TestRunRow = typeof testRuns.$inferSelect;
export type TestRunValues = Omit<typeof testRuns.$inferInsert, "submissionId">;
export type CodeMetricsRow = typeof codeMetrics.$inferSelect;
export type CodeMetricsValues = Omit<typeof codeMetrics.$inferInsert, "submissionId">;
export type StudentRef = { id: string; name: string; email: string };

const student = { id: users.id, name: users.name, email: users.email };

/** submissions with their test_runs and code_metrics. */
export function submissionsRepository(db: Executor) {
  return {
    async insert(values: SubmissionValues): Promise<string> {
      const [row] = await db.insert(submissions).values(values).returning({ id: submissions.id });
      return row!.id;
    },

    async findById(id: string): Promise<SubmissionRow | undefined> {
      return db.query.submissions.findFirst({ where: eq(submissions.id, id) });
    },

    async findWithStudent(id: string): Promise<{ sub: SubmissionRow; student: StudentRef } | undefined> {
      const [row] = await db
        .select({ sub: submissions, student })
        .from(submissions)
        .innerJoin(users, eq(users.id, submissions.studentId))
        .where(eq(submissions.id, id))
        .limit(1);
      return row;
    },

    async findAssignmentId(id: string): Promise<string | undefined> {
      const row = await db.query.submissions.findFirst({ where: eq(submissions.id, id), columns: { assignmentId: true } });
      return row?.assignmentId;
    },

    findByIds(ids: string[]) {
      return db
        .select({ id: submissions.id, studentId: submissions.studentId, language: submissions.language, sourceCode: submissions.sourceCode })
        .from(submissions)
        .where(inArray(submissions.id, ids));
    },

    /** Ids among `ids` that belong to the assignment. */
    async filterIdsInAssignment(assignmentId: string, ids: string[]): Promise<Set<string>> {
      if (ids.length === 0) return new Set();
      const rows = await db
        .select({ id: submissions.id })
        .from(submissions)
        .where(and(eq(submissions.assignmentId, assignmentId), inArray(submissions.id, ids)));
      return new Set(rows.map((r) => r.id));
    },

    /** Submissions of an assignment (optionally of one student), newest first, with the student. */
    listForAssignment(assignmentId: string, studentId?: string) {
      return db
        .select({
          id: submissions.id,
          studentId: submissions.studentId,
          language: submissions.language,
          status: submissions.status,
          verdict: submissions.verdict,
          passed: submissions.passed,
          total: submissions.total,
          createdAt: submissions.createdAt,
          student,
        })
        .from(submissions)
        .innerJoin(users, eq(users.id, submissions.studentId))
        .where(
          studentId
            ? and(eq(submissions.assignmentId, assignmentId), eq(submissions.studentId, studentId))
            : eq(submissions.assignmentId, assignmentId),
        )
        .orderBy(desc(submissions.createdAt), desc(submissions.id));
    },

    /**
     * Per assignment id: number of distinct students who submitted (`studentId` omitted),
     * or number of submissions of one student.
     */
    async countsByAssignment(studentId?: string): Promise<Map<string, number>> {
      const rows = await db
        .select({ id: submissions.assignmentId, n: studentId ? count() : countDistinct(submissions.studentId) })
        .from(submissions)
        .where(studentId ? eq(submissions.studentId, studentId) : undefined)
        .groupBy(submissions.assignmentId);
      return new Map(rows.map((r) => [r.id, Number(r.n)]));
    },

    /** A student's latest submission in each assignment. */
    latestPerAssignmentOfStudent(studentId: string) {
      return db
        .selectDistinctOn([submissions.assignmentId], {
          assignmentId: submissions.assignmentId,
          id: submissions.id,
          status: submissions.status,
          verdict: submissions.verdict,
        })
        .from(submissions)
        .where(eq(submissions.studentId, studentId))
        .orderBy(submissions.assignmentId, desc(submissions.createdAt));
    },

    /**
     * Latest submission (any status) of each student in an assignment.
     * Grading only uses submissions with status 'judged'. If the latest one is running/failed, that student is not graded yet
     * (no fallback to older submissions, so the gradebook always matches the latest submission).
     */
    latestPerStudent(assignmentId: string) {
      return db
        .selectDistinctOn([submissions.studentId], {
          id: submissions.id,
          studentId: submissions.studentId,
          language: submissions.language,
          status: submissions.status,
          verdict: submissions.verdict,
          passed: submissions.passed,
          total: submissions.total,
          createdAt: submissions.createdAt,
          student,
        })
        .from(submissions)
        .innerJoin(users, eq(users.id, submissions.studentId))
        .where(eq(submissions.assignmentId, assignmentId))
        .orderBy(submissions.studentId, desc(submissions.createdAt), desc(submissions.id));
    },

    // ---------- judging ----------

    /** Sets status 'running'; false if the submission does not exist. */
    async markRunning(id: string): Promise<boolean> {
      const rows = await db
        .update(submissions)
        .set({ status: "running", errorMessage: null })
        .where(eq(submissions.id, id))
        .returning({ id: submissions.id });
      return rows.length > 0;
    },

    async markError(id: string, message: string) {
      await db.update(submissions).set({ status: "error", errorMessage: message }).where(eq(submissions.id, id));
    },

    /** Replaces the test runs and stores the judge summary (one transaction). */
    async saveJudgeResult(
      id: string,
      runs: TestRunValues[],
      summary: Pick<SubmissionValues, "verdict" | "passed" | "total" | "compileError">,
    ) {
      await db.transaction(async (tx) => {
        await tx.delete(testRuns).where(eq(testRuns.submissionId, id));
        if (runs.length > 0) await tx.insert(testRuns).values(runs.map((r) => ({ ...r, submissionId: id })));
        await tx
          .update(submissions)
          .set({ ...summary, status: "judged", errorMessage: null, judgedAt: new Date() })
          .where(eq(submissions.id, id));
      });
    },

    /** Test runs joined with their test case, in test order. */
    listTestRuns(submissionId: string) {
      return db
        .select({ run: testRuns, tc: testCases })
        .from(testRuns)
        .innerJoin(testCases, eq(testCases.id, testRuns.testCaseId))
        .where(eq(testRuns.submissionId, submissionId))
        .orderBy(asc(testCases.ord));
    },

    async findCodeMetrics(submissionId: string): Promise<CodeMetricsRow | undefined> {
      return db.query.codeMetrics.findFirst({ where: eq(codeMetrics.submissionId, submissionId) });
    },

    async upsertCodeMetrics(submissionId: string, values: CodeMetricsValues) {
      await db
        .insert(codeMetrics)
        .values({ submissionId, ...values })
        .onConflictDoUpdate({ target: codeMetrics.submissionId, set: values });
    },
  };
}
