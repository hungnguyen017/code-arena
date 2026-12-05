import { and, asc, count, desc, eq, exists, inArray, isNotNull, lt, ne, sql } from "drizzle-orm";
import { assignments, assignmentSettings, rubricCriteria, submissions, testCases } from "../db/schema";
import type { Executor } from "./db";

export type AssignmentRow = typeof assignments.$inferSelect;
export type AssignmentValues = typeof assignments.$inferInsert;
export type TestCaseRow = typeof testCases.$inferSelect;
export type TestCaseValues = typeof testCases.$inferInsert;
export type RubricRow = typeof rubricCriteria.$inferSelect;
export type RubricValues = typeof rubricCriteria.$inferInsert;
export type GradingStatus = AssignmentRow["gradingStatus"];

/** assignments with their test_cases, rubric_criteria and assignment_settings. */
export function assignmentsRepository(db: Executor) {
  return {
    async findById(id: string): Promise<AssignmentRow | undefined> {
      const [row] = await db.select().from(assignments).where(eq(assignments.id, id)).limit(1);
      return row;
    },

    async exists(id: string): Promise<boolean> {
      const [row] = await db.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, id)).limit(1);
      return !!row;
    },

    /** Id of the assignment using `code` (other than `exceptId`), if any. */
    async findIdByCode(code: string, exceptId?: string): Promise<string | undefined> {
      const [row] = await db
        .select({ id: assignments.id })
        .from(assignments)
        .where(exceptId ? and(eq(assignments.code, code), ne(assignments.id, exceptId)) : eq(assignments.code, code))
        .limit(1);
      return row?.id;
    },

    listNewestFirst(): Promise<AssignmentRow[]> {
      return db.select().from(assignments).orderBy(desc(assignments.createdAt));
    },

    async insert(values: AssignmentValues): Promise<string> {
      const [row] = await db.insert(assignments).values(values).returning({ id: assignments.id });
      return row!.id;
    },

    async update(id: string, values: Partial<AssignmentValues>) {
      await db.update(assignments).set(values).where(eq(assignments.id, id));
    },

    async delete(id: string) {
      await db.delete(assignments).where(eq(assignments.id, id));
    },

    // ---------- test cases ----------

    listTestCases(assignmentId: string): Promise<TestCaseRow[]> {
      return db.select().from(testCases).where(eq(testCases.assignmentId, assignmentId)).orderBy(testCases.ord);
    },

    listSampleTestCases(assignmentId: string): Promise<TestCaseRow[]> {
      return db
        .select()
        .from(testCases)
        .where(and(eq(testCases.assignmentId, assignmentId), eq(testCases.isSample, true)))
        .orderBy(asc(testCases.ord));
    },

    /** Number of test cases per assignment id. */
    async testCaseCounts(): Promise<Map<string, number>> {
      const rows = await db.select({ id: testCases.assignmentId, n: count() }).from(testCases).groupBy(testCases.assignmentId);
      return new Map(rows.map((r) => [r.id, Number(r.n)]));
    },

    async testCaseIds(assignmentId: string): Promise<string[]> {
      const rows = await db.select({ id: testCases.id }).from(testCases).where(eq(testCases.assignmentId, assignmentId));
      return rows.map((r) => r.id);
    },

    async insertTestCases(rows: TestCaseValues[]) {
      await db.insert(testCases).values(rows);
    },

    async updateTestCase(id: string, values: TestCaseValues) {
      await db.update(testCases).set(values).where(eq(testCases.id, id));
    },

    async deleteTestCases(ids: string[]) {
      if (ids.length) await db.delete(testCases).where(inArray(testCases.id, ids));
    },

    // ---------- rubric ----------

    listRubric(assignmentId: string): Promise<RubricRow[]> {
      return db.select().from(rubricCriteria).where(eq(rubricCriteria.assignmentId, assignmentId)).orderBy(asc(rubricCriteria.ord));
    },

    async rubricIds(assignmentId: string): Promise<string[]> {
      const rows = await db
        .select({ id: rubricCriteria.id })
        .from(rubricCriteria)
        .where(eq(rubricCriteria.assignmentId, assignmentId));
      return rows.map((r) => r.id);
    },

    async insertRubric(rows: RubricValues[]) {
      await db.insert(rubricCriteria).values(rows);
    },

    async updateRubric(id: string, values: RubricValues) {
      await db.update(rubricCriteria).set(values).where(eq(rubricCriteria.id, id));
    },

    async deleteRubric(ids: string[]) {
      if (ids.length) await db.delete(rubricCriteria).where(inArray(rubricCriteria.id, ids));
    },

    // ---------- grading status ----------

    async setGradingStatus(id: string, status: GradingStatus) {
      await db.update(assignments).set({ gradingStatus: status }).where(eq(assignments.id, id));
    },

    /**
     * Atomically moves the assignment to 'grading' if its status allows it
     * ('open' only, or anything but 'grading'). Returns false if another request won.
     */
    async claimForGrading(id: string, from: "open" | "any"): Promise<boolean> {
      const claimed = await db
        .update(assignments)
        .set({ gradingStatus: "grading" })
        .where(
          and(
            eq(assignments.id, id),
            from === "open" ? eq(assignments.gradingStatus, "open") : ne(assignments.gradingStatus, "grading"),
          ),
        )
        .returning({ id: assignments.id });
      return claimed.length > 0;
    },

    /** Assignments past due, still 'open', with at least one judged submission. */
    async listDueForGrading(): Promise<string[]> {
      const rows = await db
        .select({ id: assignments.id })
        .from(assignments)
        .where(
          and(
            eq(assignments.gradingStatus, "open"),
            isNotNull(assignments.deadlineAt),
            lt(assignments.deadlineAt, sql`now()`),
            exists(
              db
                .select({ one: sql`1` })
                .from(submissions)
                .where(and(eq(submissions.assignmentId, assignments.id), eq(submissions.status, "judged"))),
            ),
          ),
        );
      return rows.map((r) => r.id);
    },

    /** Raw assignment_settings.plagiarism_rule (unvalidated JSON), or undefined. */
    async findPlagiarismRule(assignmentId: string): Promise<unknown> {
      const row = await db.query.assignmentSettings.findFirst({ where: eq(assignmentSettings.assignmentId, assignmentId) });
      return row?.plagiarismRule;
    },
  };
}
