import { normalizeTestCase, type AssignmentDetail, type AssignmentInput, type AssignmentSummary } from "@code-arena/shared";
import { badRequest, conflict, notFound } from "../lib/errors";
import {
  toAssignmentDetail,
  toAssignmentSummary,
  toAssignmentValues,
  toRubricValues,
  toTestCaseValues,
} from "../mappers/assignments";
import { isUniqueViolation, type Repositories } from "../repositories";
import type { User } from "../types";

/**
 * Normalizes test cases to canonical form (input = JSON array of arguments, expected = serializeValue)
 * for string comparison with driver output. Schema already validated; errors -> 400 invalid_tests with per-test messages.
 */
function normalizeInput(input: AssignmentInput): AssignmentInput {
  const messages: string[] = [];
  const testCases = input.testCases.map((t, i) => {
    const r = normalizeTestCase(input.signature, t.input, t.expectedOutput);
    if (!r.ok) {
      messages.push(`Test ${i + 1}: ${r.error}`);
      return t;
    }
    return { ...t, input: r.input, expectedOutput: r.expectedOutput };
  });
  if (messages.length) throw badRequest("invalid_tests", { messages });
  return { ...input, testCases };
}

/** Maps a unique violation on assignments.code (race with the pre-check) to 409 code_taken. */
async function codeTakenOnConflict<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict("code_taken");
    throw err;
  }
}

export type AssignmentService = ReturnType<typeof createAssignmentService>;

export function createAssignmentService(repos: Repositories) {
  async function detail(id: string, teacher: boolean): Promise<AssignmentDetail> {
    const a = await repos.assignments.findById(id);
    if (!a) throw notFound();
    const [tests, rubric] = await Promise.all([repos.assignments.listTestCases(id), repos.assignments.listRubric(id)]);
    return toAssignmentDetail(a, tests, rubric, teacher);
  }

  return {
    /** Teachers: submission count = distinct students. Students: own submission count and latest submission. */
    async list(user: User): Promise<AssignmentSummary[]> {
      const teacher = user.role === "teacher";
      const [rows, testCounts, subCounts, latest] = await Promise.all([
        repos.assignments.listNewestFirst(),
        repos.assignments.testCaseCounts(),
        repos.submissions.countsByAssignment(teacher ? undefined : user.id),
        teacher ? Promise.resolve([]) : repos.submissions.latestPerAssignmentOfStudent(user.id),
      ]);
      const latestMap = new Map(latest.map((r) => [r.assignmentId, r]));
      return rows.map((a) =>
        toAssignmentSummary(
          a,
          { testCases: testCounts.get(a.id) ?? 0, submissions: subCounts.get(a.id) ?? 0 },
          latestMap.get(a.id),
        ),
      );
    },

    get(id: string, user: User): Promise<AssignmentDetail> {
      return detail(id, user.role === "teacher");
    },

    async create(body: AssignmentInput, userId: string): Promise<AssignmentDetail> {
      const input = normalizeInput(body);
      if (await repos.assignments.findIdByCode(input.code)) throw conflict("code_taken");

      const id = await codeTakenOnConflict(() =>
        repos.transaction(async (tx) => {
          const id = await tx.assignments.insert({ ...toAssignmentValues(input), createdBy: userId });
          await tx.assignments.insertTestCases(input.testCases.map((t, ord) => toTestCaseValues(id, t, ord)));
          await tx.assignments.insertRubric(input.rubric.map((r, ord) => toRubricValues(id, r, ord)));
          return id;
        }),
      );
      return detail(id, true);
    },

    /**
     * Replaces the assignment and syncs test cases / rubric by id:
     * items with an id are updated, items without are inserted, missing ones are deleted.
     */
    async update(id: string, body: AssignmentInput): Promise<AssignmentDetail> {
      const input = normalizeInput(body);
      if (!(await repos.assignments.exists(id))) throw notFound();
      if (await repos.assignments.findIdByCode(input.code, id)) throw conflict("code_taken");

      await codeTakenOnConflict(() =>
        repos.transaction(async (tx) => {
          await tx.assignments.update(id, toAssignmentValues(input));

          const [oldTests, oldRubric] = await Promise.all([tx.assignments.testCaseIds(id), tx.assignments.rubricIds(id)]);
          const testIds = new Set(oldTests);
          const rubricIds = new Set(oldRubric);
          if (input.testCases.some((t) => t.id && !testIds.has(t.id))) {
            throw badRequest("invalid_id", { message: "test case id không thuộc bài tập" });
          }
          if (input.rubric.some((r) => r.id && !rubricIds.has(r.id))) {
            throw badRequest("invalid_id", { message: "rubric id không thuộc bài tập" });
          }

          const keepTests = new Set(input.testCases.flatMap((t) => (t.id ? [t.id] : [])));
          await tx.assignments.deleteTestCases(oldTests.filter((x) => !keepTests.has(x)));
          const keepRubric = new Set(input.rubric.flatMap((r) => (r.id ? [r.id] : [])));
          await tx.assignments.deleteRubric(oldRubric.filter((x) => !keepRubric.has(x)));

          for (const [ord, t] of input.testCases.entries()) {
            const values = toTestCaseValues(id, t, ord);
            if (t.id) await tx.assignments.updateTestCase(t.id, values);
            else await tx.assignments.insertTestCases([values]);
          }
          for (const [ord, r] of input.rubric.entries()) {
            const values = toRubricValues(id, r, ord);
            if (r.id) await tx.assignments.updateRubric(r.id, values);
            else await tx.assignments.insertRubric([values]);
          }
        }),
      );
      return detail(id, true);
    },

    async delete(id: string): Promise<void> {
      await repos.assignments.delete(id);
    },
  };
}
