import {
  assignmentDetailSchema,
  assignmentInputSchema,
  assignmentSummarySchema,
  normalizeTestCase,
  type FunctionSignature,
  type AssignmentDetail,
  type AssignmentInput,
  type AssignmentSummary,
  type RubricCriterion,
  type TestCase,
} from "@code-arena/shared";
import { and, count, countDistinct, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import { requireTeacher, requireUser } from "../auth/session";
import type { Db } from "../db/client";
import { assignments, rubricCriteria, submissions, testCases } from "../db/schema";
import { parseSignature } from "../sandbox/function";
import type { AppEnv } from "../types";
import { z } from "zod";
import { jsonBody, okSchema, returns } from "../lib/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const assignmentRoutes = new Hono<AppEnv>();

assignmentRoutes.use("*", requireUser);

class BadRequest extends Error {}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

async function loadDetail(db: Db, id: string, teacher: boolean): Promise<AssignmentDetail | null> {
  const [a] = await db.select().from(assignments).where(eq(assignments.id, id)).limit(1);
  // Assignment belongs to an experiment dataset: students cannot see it.
  if (!a || (a.isDataset && !teacher)) return null;
  const [tests, rubric] = await Promise.all([
    db.select().from(testCases).where(eq(testCases.assignmentId, id)).orderBy(testCases.ord),
    db.select().from(rubricCriteria).where(eq(rubricCriteria.assignmentId, id)).orderBy(rubricCriteria.ord),
  ]);
  const visible = teacher ? tests : tests.filter((t) => t.isSample);
  return {
    id: a.id,
    code: a.code,
    title: a.title,
    statementMd: a.statementMd,
    languages: a.languages,
    // null = legacy stdin/stdout assignment (can no longer be graded); see LEGACY_ASSIGNMENT_MESSAGE.
    signature: parseSignature(a.signature) as FunctionSignature,
    referenceSolution: teacher ? a.referenceSolution : null,
    timeLimitMs: a.timeLimitMs,
    memoryLimitMb: a.memoryLimitMb,
    deadlineAt: a.deadlineAt?.toISOString() ?? null,
    gradingStatus: a.gradingStatus,
    testCases: visible.map<TestCase>((t) => ({
      id: t.id,
      ord: t.ord,
      input: t.input,
      expectedOutput: t.expectedOutput,
      isSample: t.isSample,
      note: t.note,
    })),
    hiddenTestCount: tests.filter((t) => !t.isSample).length,
    rubric: rubric.map<RubricCriterion>((r) => ({
      id: r.id,
      ord: r.ord,
      key: r.key,
      name: r.name,
      description: r.description,
      maxPoints: r.maxPoints,
    })),
    isDataset: a.isDataset,
  };
}

assignmentRoutes.get("/", returns(z.array(assignmentSummarySchema), { summary: "List assignments" }), async (c) => {
  const db = c.var.db;
  const user = c.var.user!;
  const teacher = user.role === "teacher";

  const [rows, tcCounts, subCounts, latest] = await Promise.all([
    db
      .select()
      .from(assignments)
      .where(teacher ? undefined : eq(assignments.isDataset, false))
      .orderBy(desc(assignments.createdAt)),
    db.select({ id: testCases.assignmentId, n: count() }).from(testCases).groupBy(testCases.assignmentId),
    db
      .select({
        id: submissions.assignmentId,
        n: teacher ? countDistinct(submissions.studentId) : count(),
      })
      .from(submissions)
      .where(teacher ? undefined : eq(submissions.studentId, user.id))
      .groupBy(submissions.assignmentId),
    teacher
      ? Promise.resolve([])
      : db
          .selectDistinctOn([submissions.assignmentId], {
            assignmentId: submissions.assignmentId,
            id: submissions.id,
            status: submissions.status,
            verdict: submissions.verdict,
          })
          .from(submissions)
          .where(eq(submissions.studentId, user.id))
          .orderBy(submissions.assignmentId, desc(submissions.createdAt)),
  ]);

  const tcMap = new Map(tcCounts.map((r) => [r.id, Number(r.n)]));
  const subMap = new Map(subCounts.map((r) => [r.id, Number(r.n)]));
  const latestMap = new Map(latest.map((r) => [r.assignmentId, r]));

  return c.json<AssignmentSummary[]>(
    rows.map((a) => {
      const l = latestMap.get(a.id);
      return {
        id: a.id,
        code: a.code,
        title: a.title,
        languages: a.languages,
        deadlineAt: a.deadlineAt?.toISOString() ?? null,
        gradingStatus: a.gradingStatus,
        testCaseCount: tcMap.get(a.id) ?? 0,
        submissionCount: subMap.get(a.id) ?? 0,
        myLatest: l ? { id: l.id, status: l.status, verdict: l.verdict } : null,
        isDataset: a.isDataset,
      };
    }),
  );
});

assignmentRoutes.post("/", returns(assignmentDetailSchema, { status: 201, summary: "Create assignment (teacher)" }), requireTeacher, jsonBody(assignmentInputSchema), async (c) => {
  const body = c.req.valid("json");
  const norm = normalizeInput(body);
  if (!norm.ok) return c.json({ error: "invalid_tests", messages: norm.messages }, 400);
  const input = norm.input;
  const db = c.var.db;

  const [dup] = await db.select({ id: assignments.id }).from(assignments).where(eq(assignments.code, input.code)).limit(1);
  if (dup) return c.json({ error: "code_taken" }, 409);

  try {
    const id = await db.transaction(async (tx) => {
      const [a] = await tx
        .insert(assignments)
        .values({ ...assignmentFields(input), createdBy: c.var.user!.id })
        .returning({ id: assignments.id });
      await tx.insert(testCases).values(input.testCases.map((t, ord) => testRow(a!.id, t, ord)));
      await tx.insert(rubricCriteria).values(input.rubric.map((r, ord) => rubricRow(a!.id, r, ord)));
      return a!.id;
    });
    return c.json(await loadDetail(db, id, true), 201);
  } catch (err) {
    if (isUniqueViolation(err)) return c.json({ error: "code_taken" }, 409);
    throw err;
  }
});

/**
 * Normalizes test cases to canonical form (input = JSON array of arguments, expected = serializeValue)
 * for string comparison with driver output. Schema already validated; errors here -> 400 with per-test messages.
 */
function normalizeInput(input: AssignmentInput): { ok: true; input: AssignmentInput } | { ok: false; messages: string[] } {
  const messages: string[] = [];
  const testCases = input.testCases.map((t, i) => {
    const r = normalizeTestCase(input.signature, t.input, t.expectedOutput);
    if (!r.ok) {
      messages.push(`Test ${i + 1}: ${r.error}`);
      return t;
    }
    return { ...t, input: r.input, expectedOutput: r.expectedOutput };
  });
  if (messages.length) return { ok: false, messages };
  return { ok: true, input: { ...input, testCases } };
}

function assignmentFields(input: AssignmentInput) {
  return {
    code: input.code,
    title: input.title,
    statementMd: input.statementMd,
    // Keep the teacher's order (first language = editor default). Starter code is always templateFor(signature, language).
    languages: input.languages,
    signature: input.signature,
    referenceSolution: input.referenceSolution,
    timeLimitMs: input.timeLimitMs,
    memoryLimitMb: input.memoryLimitMb,
    deadlineAt: input.deadlineAt ? new Date(input.deadlineAt) : null,
  };
}

const testRow = (assignmentId: string, t: AssignmentInput["testCases"][number], ord: number) => ({
  assignmentId,
  ord,
  input: t.input,
  expectedOutput: t.expectedOutput,
  isSample: t.isSample,
  note: t.note ?? null,
});

const rubricRow = (assignmentId: string, r: AssignmentInput["rubric"][number], ord: number) => ({
  assignmentId,
  ord,
  key: r.key,
  name: r.name,
  description: r.description,
  maxPoints: r.maxPoints,
});

assignmentRoutes.get("/:id", returns(assignmentDetailSchema, { summary: "Assignment detail" }), async (c) => {
  const id = c.req.param("id");
  if (!UUID_RE.test(id)) return c.json({ error: "not_found" }, 404);
  const detail = await loadDetail(c.var.db, id, c.var.user!.role === "teacher");
  if (!detail) return c.json({ error: "not_found" }, 404);
  return c.json(detail);
});

assignmentRoutes.put("/:id", returns(assignmentDetailSchema, { summary: "Update assignment (teacher)" }), requireTeacher, jsonBody(assignmentInputSchema), async (c) => {
  const id = c.req.param("id");
  if (!UUID_RE.test(id)) return c.json({ error: "not_found" }, 404);
  const body = c.req.valid("json");
  const norm = normalizeInput(body);
  if (!norm.ok) return c.json({ error: "invalid_tests", messages: norm.messages }, 400);
  const input = norm.input;
  const db = c.var.db;

  const [existing] = await db.select({ id: assignments.id }).from(assignments).where(eq(assignments.id, id)).limit(1);
  if (!existing) return c.json({ error: "not_found" }, 404);
  const [dup] = await db
    .select({ id: assignments.id })
    .from(assignments)
    .where(and(eq(assignments.code, input.code), ne(assignments.id, id)))
    .limit(1);
  if (dup) return c.json({ error: "code_taken" }, 409);

  try {
    await db.transaction(async (tx) => {
      await tx.update(assignments).set(assignmentFields(input)).where(eq(assignments.id, id));

      const [oldTests, oldRubric] = await Promise.all([
        tx.select({ id: testCases.id }).from(testCases).where(eq(testCases.assignmentId, id)),
        tx.select({ id: rubricCriteria.id }).from(rubricCriteria).where(eq(rubricCriteria.assignmentId, id)),
      ]);
      const testIds = new Set(oldTests.map((t) => t.id));
      const rubricIds = new Set(oldRubric.map((r) => r.id));
      if (input.testCases.some((t) => t.id && !testIds.has(t.id))) throw new BadRequest("test case id không thuộc bài tập");
      if (input.rubric.some((r) => r.id && !rubricIds.has(r.id))) throw new BadRequest("rubric id không thuộc bài tập");

      const keepTests = new Set(input.testCases.flatMap((t) => (t.id ? [t.id] : [])));
      const dropTests = [...testIds].filter((x) => !keepTests.has(x));
      if (dropTests.length) await tx.delete(testCases).where(inArray(testCases.id, dropTests));
      const keepRubric = new Set(input.rubric.flatMap((r) => (r.id ? [r.id] : [])));
      const dropRubric = [...rubricIds].filter((x) => !keepRubric.has(x));
      if (dropRubric.length) await tx.delete(rubricCriteria).where(inArray(rubricCriteria.id, dropRubric));

      for (const [ord, t] of input.testCases.entries()) {
        if (t.id) await tx.update(testCases).set(testRow(id, t, ord)).where(eq(testCases.id, t.id));
        else await tx.insert(testCases).values(testRow(id, t, ord));
      }
      for (const [ord, r] of input.rubric.entries()) {
        if (r.id) await tx.update(rubricCriteria).set(rubricRow(id, r, ord)).where(eq(rubricCriteria.id, r.id));
        else await tx.insert(rubricCriteria).values(rubricRow(id, r, ord));
      }
    });
  } catch (err) {
    if (err instanceof BadRequest) return c.json({ error: "invalid_id", message: err.message }, 400);
    if (isUniqueViolation(err)) return c.json({ error: "code_taken" }, 409);
    throw err;
  }
  return c.json(await loadDetail(db, id, true));
});

assignmentRoutes.delete("/:id", returns(okSchema, { summary: "Delete assignment (teacher)" }), requireTeacher, async (c) => {
  const id = c.req.param("id");
  if (!UUID_RE.test(id)) return c.json({ error: "not_found" }, 404);
  await c.var.db.delete(assignments).where(eq(assignments.id, id));
  return c.json({ ok: true });
});
