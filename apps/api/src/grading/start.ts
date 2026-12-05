import { and, eq, exists, isNotNull, lt, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { assignments, submissions } from "../db/schema";

export type StartResult = { ok: true; instanceId: string } | { ok: false; reason: "already_grading" | "start_failed"; message?: string };

/**
 * Chuyển bài tập sang 'grading' một cách nguyên tử (chỉ một request/cron thắng) rồi tạo workflow chấm.
 * `from`: các trạng thái được phép bắt đầu ('open' cho cron; 'open' | 'graded' khi GV bấm chấm).
 * Tạo workflow lỗi → trả trạng thái cũ.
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

/** Cron: bài tập đã quá hạn, còn 'open' và có ít nhất một bài nộp đã chấm test → bắt đầu chấm. */
export async function startDueGradings(db: Db, env: Env): Promise<string[]> {
  const due = await db
    .select({ id: assignments.id })
    .from(assignments)
    .where(
      and(
        eq(assignments.gradingStatus, "open"),
        // Bộ dữ liệu thực nghiệm không chấm chính thức.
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
