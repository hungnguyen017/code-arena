import { and, eq, exists, isNotNull, lt, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { assignments, submissions } from "../db/schema";

export type StartResult = { ok: true; instanceId: string } | { ok: false; reason: "already_grading" | "start_failed"; message?: string };

/**
 * Atomically moves the assignment to 'grading' (only one request/cron wins), then creates the grading workflow.
 * `from`: states allowed to start grading ('open' for cron; 'open' | 'graded' when the teacher triggers grading).
 * If workflow creation fails, restores the previous state.
 */
export async function startGrading(
  db: Db,
  env: Env,
  assignmentId: string,
  from: "open" | "any",
): Promise<StartResult> {
  const prev = await db.query.assignments.findFirst({
    where: eq(assignments.id, assignmentId),
    columns: { gradingStatus: true },
  });
  if (!prev) return { ok: false, reason: "start_failed", message: "assignment not found" };
  const claimed = await db
    .update(assignments)
    .set({ gradingStatus: "grading" })
    .where(
      and(
        eq(assignments.id, assignmentId),
        from === "open" ? eq(assignments.gradingStatus, "open") : ne(assignments.gradingStatus, "grading"),
      ),
    )
    .returning({ id: assignments.id });
  if (claimed.length === 0) return { ok: false, reason: "already_grading" };

  const instanceId = `grade-${assignmentId}-${Date.now()}`;
  try {
    await env.GRADE_WORKFLOW.create({ id: instanceId, params: { assignmentId } });
    return { ok: true, instanceId };
  } catch (err) {
    console.error(`cannot start grade workflow for ${assignmentId}`, err);
    await db
      .update(assignments)
      .set({ gradingStatus: prev.gradingStatus === "grading" ? "open" : prev.gradingStatus })
      .where(eq(assignments.id, assignmentId));
    return { ok: false, reason: "start_failed", message: String(err) };
  }
}

/** Cron: assignment is past due, still 'open', and has at least one test-judged submission: start grading. */
export async function startDueGradings(db: Db, env: Env): Promise<string[]> {
  const due = await db
    .select({ id: assignments.id })
    .from(assignments)
    .where(
      and(
        eq(assignments.gradingStatus, "open"),
        // Experiment datasets are not graded officially.
        eq(assignments.isDataset, false),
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
  const started: string[] = [];
  for (const { id } of due) {
    const r = await startGrading(db, env, id, "open");
    if (r.ok) started.push(r.instanceId);
  }
  return started;
}
