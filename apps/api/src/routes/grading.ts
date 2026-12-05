import {
  assignmentGradingStateSchema,
  gradebookRowSchema,
  gradeUpdateInputSchema,
  gradeViewSchema,
  isPlagiarismFlagged,
  type AssignmentGradingState,
  type GradebookRow,
  type MatchedLines,
  type RiskLevel,
} from "@code-arena/shared";
import { count, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { requireTeacher } from "../auth/session";
import { assignments, grades, submissions } from "../db/schema";
import { gradeViewForViewer, loadGradeViews } from "../grading/gradeView";
import {
  latestScanBatch,
  latestSubmissions,
  loadRubric,
  plagiarismRuleFor,
  similarityByScans,
  summarizeScans,
} from "../grading/queries";
import { startGrading } from "../grading/start";
import { getSettings } from "../lib/settings";
import type { AppEnv } from "../types";
import { z } from "zod";
import { instanceIdSchema, jsonBody, returns } from "../lib/validate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (s: string) => UUID_RE.test(s);

export const gradingRoutes = new Hono<AppEnv>();

gradingRoutes.use("/assignments/:id/grade", requireTeacher);
gradingRoutes.use("/assignments/:id/grading", requireTeacher);
gradingRoutes.use("/assignments/:id/gradebook", requireTeacher);
gradingRoutes.use("/grades/*", requireTeacher);

/** Teacher triggers grading (Group 1.1 + AI). 409 if grading is already running. */
gradingRoutes.post("/assignments/:id/grade", returns(instanceIdSchema, { status: 202, summary: "Start grading an assignment" }), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const db = c.var.db;
  const a = await db.query.assignments.findFirst({ where: eq(assignments.id, id), columns: { id: true, isDataset: true } });
  if (!a) return c.json({ error: "not_found" }, 404);
  // Experiment datasets: graded only via /api/experiments (does not write the grades table).
  if (a.isDataset) return c.json({ error: "dataset_assignment" }, 400);
  const r = await startGrading(db, c.env, id, "any");
  if (r.ok) return c.json({ instanceId: r.instanceId }, 202);
  if (r.reason === "already_grading") return c.json({ error: "already_grading" }, 409);
  return c.json({ error: "start_failed", message: r.message }, 500);
});

/** Grading progress. */
gradingRoutes.get("/assignments/:id/grading", returns(assignmentGradingStateSchema, { summary: "Grading progress" }), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const db = c.var.db;
  const a = await db.query.assignments.findFirst({ where: eq(assignments.id, id), columns: { gradingStatus: true } });
  if (!a) return c.json({ error: "not_found" }, 404);

  const judgedIds = (await latestSubmissions(db, id)).filter((s) => s.status === "judged").map((s) => s.id);
  const graded = judgedIds.length
    ? ((await db.select({ n: count() }).from(grades).where(inArray(grades.submissionId, judgedIds)))[0]?.n ?? 0)
    : 0;
  // The latest scan run may contain several scans (one per language): summarize into one status.
  const scans = await latestScanBatch(db, id);
  return c.json<AssignmentGradingState>({
    gradingStatus: a.gradingStatus,
    scan: summarizeScans(scans),
    graded,
    total: judgedIds.length,
  });
});

/** Gradebook: latest submission of each student, similarity (latest scan run), score. Sorted by student name. */
gradingRoutes.get("/assignments/:id/gradebook", returns(z.array(gradebookRowSchema), { summary: "Gradebook" }), async (c) => {
  const id = c.req.param("id");
  if (!isUuid(id)) return c.json({ error: "not_found" }, 404);
  const db = c.var.db;
  const a = await db.query.assignments.findFirst({ where: eq(assignments.id, id), columns: { id: true } });
  if (!a) return c.json({ error: "not_found" }, 404);

  const latest = await latestSubmissions(db, id);
  const ids = latest.map((s) => s.id);
  const rubric = await loadRubric(db, id);
  const scans = await latestScanBatch(db, id);
  const sims = await similarityByScans(
    db,
    scans.filter((s) => s.status === "done").map((s) => s.id),
    ids,
  );
  const rule = await plagiarismRuleFor(db, id, await getSettings(db, c.env, "plagiarism"));
  const views = await loadGradeViews(db, ids, rubric);

  const rows: GradebookRow[] = latest.map((s) => {
    const sim = sims.get(s.id);
    return {
      student: s.student,
      submission: {
        id: s.id,
        status: s.status,
        verdict: s.verdict,
        passed: s.passed,
        total: s.total,
        createdAt: s.createdAt.toISOString(),
      },
      similarity: sim
        ? {
            maxSimilarity: sim.maxSimilarity,
            riskLevel: sim.riskLevel as RiskLevel,
            reportUrl: sim.reportUrl,
            matchedLines: (sim.matchedLines as MatchedLines[] | null) ?? [],
            aiExplanation: sim.aiExplanation,
          }
        : null,
      flagged: sim ? isPlagiarismFlagged({ risk_level: sim.riskLevel as RiskLevel, max_similarity: sim.maxSimilarity }, rule) : false,
      grade: views.get(s.id) ?? null,
    };
  });
  rows.sort((x, y) => x.student.name.localeCompare(y.student.name) || x.student.email.localeCompare(y.student.email));
  return c.json(rows);
});

/** Teacher approves or edits the score. */
gradingRoutes.patch("/grades/:submissionId", returns(gradeViewSchema, { summary: "Approve or edit grade" }), jsonBody(gradeUpdateInputSchema), async (c) => {
  const submissionId = c.req.param("submissionId");
  if (!isUuid(submissionId)) return c.json({ error: "not_found" }, 404);
  const body = c.req.valid("json");
  const input = body;
  if (input.action === "override" && input.teacherScore === undefined) {
    return c.json(
      { error: "validation_error", issues: [{ path: ["teacherScore"], message: "teacherScore là bắt buộc khi override" }] },
      400,
    );
  }

  const db = c.var.db;
  const set: Partial<typeof grades.$inferInsert> = { updatedAt: new Date() };
  if (input.action === "approve") {
    // Approve = accept the AI score.
    set.reviewStatus = "approved";
    set.teacherScore = null;
  } else {
    set.reviewStatus = "overridden";
    set.teacherScore = input.teacherScore!;
  }
  if (input.teacherNote !== undefined) set.teacherNote = input.teacherNote;

  const updated = await db.update(grades).set(set).where(eq(grades.submissionId, submissionId)).returning({ id: grades.submissionId });
  if (updated.length === 0) return c.json({ error: "not_found" }, 404);

  const sub = await db.query.submissions.findFirst({
    where: eq(submissions.id, submissionId),
    columns: { assignmentId: true },
  });
  const rubric = await loadRubric(db, sub!.assignmentId);
  const view = await gradeViewForViewer(db, submissionId, rubric, true);
  return c.json(view);
});
