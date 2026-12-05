import {
  isPlagiarismFlagged,
  plagiarismSettingsSchema,
  type AssignmentGradingState,
  type GradebookRow,
  type GradeUpdateInput,
  type GradeView,
  type GradingContext,
  type GradingPlan,
  type LineRange,
  type StarterCode,
  type PromptVersion,
  type SettingsValues,
} from "@code-arena/shared";
import type { GradeResult } from "../ai";
import { conflict, notFound, AppError, validationError } from "../lib/errors";
import { toGradingRubric, type GradingRubric } from "../mappers/assignments";
import { toGradeView, type RubricLite } from "../mappers/grading";
import { toGradebookSimilarity, toSimilarityResult, summarizeScans } from "../mappers/similarity";
import { toCodeMetrics } from "../mappers/submissions";
import type { GradeValues, Repositories, SimilarityResultRow } from "../repositories";
import { parseSignature } from "../sandbox/function";
import type { SettingsService } from "./settings";

export type StartResult = { ok: true; instanceId: string } | { ok: false; reason: "already_grading" | "start_failed"; message?: string };

export type PlagiarismRule = Pick<SettingsValues["plagiarism"], "riskLevels" | "minSimilarity">;

export type SimilaritySource =
  /**
   * Result of one specific scan run: batchId = similarity_scans.batch_id (taking the 'done' scan
   * that contains this submission). null = grade without duplicate-detection data.
   */
  | { batchId: string | null }
  /** Latest result available for this submission. */
  | "latest";

export type RunMeta = { plan: GradingPlan; promptVersion: PromptVersion; model: string };

export class GradingContextError extends Error {}

export type GradingService = ReturnType<typeof createGradingService>;

export function createGradingService(repos: Repositories, settings: SettingsService, env: Env) {
  async function loadRubric(assignmentId: string): Promise<GradingRubric> {
    return (await repos.assignments.listRubric(assignmentId)).map(toGradingRubric);
  }

  /** Flag rule: assignment_settings.plagiarism_rule (if valid) merged over Settings -> plagiarism. */
  async function plagiarismRule(assignmentId: string, global: SettingsValues["plagiarism"]): Promise<PlagiarismRule> {
    const parsed = plagiarismSettingsSchema.partial().safeParse((await repos.assignments.findPlagiarismRule(assignmentId)) ?? {});
    const own = parsed.success ? parsed.data : {};
    return {
      riskLevels: own.riskLevels ?? global.riskLevels,
      minSimilarity: own.minSimilarity !== undefined ? own.minSimilarity : global.minSimilarity,
    };
  }

  /** GradeView for a viewer. Student: null while awaiting teacher approval; no viva questions / run info. */
  async function viewFor(submissionId: string, rubric: RubricLite, isTeacher: boolean): Promise<GradeView | null> {
    const row = await repos.grading.findGrade(submissionId);
    if (!row) return null;
    if (!isTeacher && row.grade.reviewStatus === "pending_review") return null;
    return toGradeView(row.grade, row.run, rubric, isTeacher);
  }

  async function requireAssignment(id: string) {
    const a = await repos.assignments.findById(id);
    if (!a) throw notFound();
    return a;
  }

  /**
   * Atomically moves the assignment to 'grading' (only one request/cron wins), then creates the grading workflow.
   * `from`: states allowed to start grading ('open' for cron; anything but 'grading' when the teacher triggers it).
   * If workflow creation fails, restores the previous state.
   */
  async function startGrading(assignmentId: string, from: "open" | "any"): Promise<StartResult> {
    const prev = await repos.assignments.findById(assignmentId);
    if (!prev) return { ok: false, reason: "start_failed", message: "assignment not found" };
    if (!(await repos.assignments.claimForGrading(assignmentId, from))) return { ok: false, reason: "already_grading" };

    const instanceId = `grade-${assignmentId}-${Date.now()}`;
    try {
      await env.GRADE_WORKFLOW.create({ id: instanceId, params: { assignmentId } });
      return { ok: true, instanceId };
    } catch (err) {
      console.error(`cannot start grade workflow for ${assignmentId}`, err);
      await repos.assignments.setGradingStatus(assignmentId, prev.gradingStatus === "grading" ? "open" : prev.gradingStatus);
      return { ok: false, reason: "start_failed", message: String(err) };
    }
  }

  return {
    loadRubric,
    plagiarismRule,
    viewFor,
    startGrading,

    /** Teacher trigger: 409 already_grading, 500 start_failed. */
    async start(assignmentId: string): Promise<{ instanceId: string }> {
      await requireAssignment(assignmentId);
      const r = await startGrading(assignmentId, "any");
      if (r.ok) return { instanceId: r.instanceId };
      if (r.reason === "already_grading") throw conflict("already_grading");
      throw new AppError(500, "start_failed", { message: r.message });
    },

    /** Cron: assignments past due, still 'open', with at least one judged submission. Returns started instance ids. */
    async startDue(): Promise<string[]> {
      const started: string[] = [];
      for (const id of await repos.assignments.listDueForGrading()) {
        const r = await startGrading(id, "open");
        if (r.ok) started.push(r.instanceId);
      }
      return started;
    },

    async state(assignmentId: string): Promise<AssignmentGradingState> {
      const a = await requireAssignment(assignmentId);
      const judgedIds = (await repos.submissions.latestPerStudent(assignmentId)).filter((s) => s.status === "judged").map((s) => s.id);
      const graded = await repos.grading.countGrades(judgedIds);
      // The latest scan run may contain several scans (one per language): summarize into one status.
      const scans = await repos.similarity.latestBatch(assignmentId);
      return { gradingStatus: a.gradingStatus, scan: summarizeScans(scans), graded, total: judgedIds.length };
    },

    /** Latest submission of each student, similarity (latest scan run), score. Sorted by student name. */
    async gradebook(assignmentId: string): Promise<GradebookRow[]> {
      await requireAssignment(assignmentId);
      const latest = await repos.submissions.latestPerStudent(assignmentId);
      const ids = latest.map((s) => s.id);
      const rubric = await loadRubric(assignmentId);
      const scans = await repos.similarity.latestBatch(assignmentId);
      const sims = await repos.similarity.resultsByScans(
        scans.filter((s) => s.status === "done").map((s) => s.id),
        ids,
      );
      const rule = await plagiarismRule(assignmentId, await settings.get("plagiarism"));
      const views = new Map<string, GradeView>();
      for (const { grade, run } of await repos.grading.listGrades(ids)) {
        const v = toGradeView(grade, run, rubric, true);
        if (v) views.set(grade.submissionId, v);
      }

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
          similarity: sim ? toGradebookSimilarity(sim) : null,
          flagged: sim ? isPlagiarismFlagged(toSimilarityResult(sim, s.studentId), rule) : false,
          grade: views.get(s.id) ?? null,
        };
      });
      rows.sort((x, y) => x.student.name.localeCompare(y.student.name) || x.student.email.localeCompare(y.student.email));
      return rows;
    },

    /** Teacher approves (accepts the AI score) or overrides it. */
    async updateGrade(submissionId: string, input: GradeUpdateInput): Promise<GradeView | null> {
      if (input.action === "override" && input.teacherScore === undefined) {
        throw validationError([{ path: ["teacherScore"], message: "teacherScore là bắt buộc khi override" }]);
      }
      const set: Partial<GradeValues> = { updatedAt: new Date() };
      if (input.action === "approve") {
        set.reviewStatus = "approved";
        set.teacherScore = null;
      } else {
        set.reviewStatus = "overridden";
        set.teacherScore = input.teacherScore!;
      }
      if (input.teacherNote !== undefined) set.teacherNote = input.teacherNote;

      if (!(await repos.grading.updateGrade(submissionId, set))) throw notFound();
      const assignmentId = await repos.submissions.findAssignmentId(submissionId);
      return viewFor(submissionId, await loadRubric(assignmentId!), true);
    },

    /**
     * Builds the GradingContext for a submission (assignment, rubric, source code, test results, code metrics, similarity).
     */
    async buildContext(
      submissionId: string,
      plagiarism: SettingsValues["plagiarism"],
      similarity: SimilaritySource = "latest",
    ): Promise<GradingContext> {
      const sub = await repos.submissions.findById(submissionId);
      if (!sub) throw new GradingContextError(`submission ${submissionId} not found`);
      const assignment = await repos.assignments.findById(sub.assignmentId);
      if (!assignment) throw new GradingContextError(`assignment ${sub.assignmentId} not found`);

      const rubric = await loadRubric(assignment.id);
      const runs = (await repos.submissions.listTestRuns(submissionId)).map(({ run, tc }) => ({
        ord: tc.ord,
        isSample: tc.isSample,
        verdict: run.verdict,
        timeMs: run.timeMs,
        memoryKb: run.memoryKb,
      }));
      const metrics = toCodeMetrics(await repos.submissions.findCodeMetrics(submissionId));

      let simRow: SimilarityResultRow | undefined;
      if (similarity === "latest") simRow = await repos.similarity.latestResult(submissionId);
      else if (similarity.batchId) simRow = await repos.similarity.resultInBatch(similarity.batchId, submissionId);
      const sim = simRow ? toSimilarityResult(simRow, sub.studentId) : null;
      const rule = await plagiarismRule(assignment.id, plagiarism);

      return {
        assignment: {
          code: assignment.code,
          title: assignment.title,
          statementMd: assignment.statementMd,
          // Submission language (an assignment may allow several languages).
          language: sub.language,
          referenceSolution: assignment.referenceSolution,
          signature: parseSignature(assignment.signature),
          starterCode: (assignment.starterCode as StarterCode | null)?.[sub.language] ?? null,
        },
        rubric,
        submission: { id: sub.id, sourceCode: sub.sourceCode, editableRanges: (sub.editableRanges as LineRange[] | null) ?? null },
        tests: { passed: sub.passed, total: sub.total, compileError: sub.compileError, runs },
        metrics,
        similarity: sim,
        flagged: isPlagiarismFlagged(sim, rule),
        vivaQuestionCount: plagiarism.vivaQuestionCount,
      };
    },

    /**
     * Records one grading run in grading_runs (always, even on failure) and, if there is output, updates grades.
     *
     * On error: output = null, total_score = null, self_check_log gets a trailing `{ error }` element
     * (output may still accompany an error when self-check is still wrong after running out of turns: the score is saved, awaiting teacher approval).
     * plagiarism_flag in the output is set from `flagged` (decided by code rules; plans A/B do not see Group 1.1 data).
     *
     * Regrade: grades are replaced with the new AI score (review_status recomputed, teacher_score cleared),
     * keeping only the teacher's teacher_note.
     */
    async record(
      submissionId: string,
      meta: RunMeta,
      result: GradeResult,
      flagged: boolean,
    ): Promise<{ runId: string; graded: boolean; reviewStatus: string | null }> {
      const log: unknown[] = [...result.selfCheckLog];
      const output = result.output ? { ...result.output, plagiarism_flag: flagged } : null;
      if (result.error) log.push({ error: result.error });
      return repos.transaction(async (tx) => {
        const runId = await tx.grading.insertRun({
          submissionId,
          plan: meta.plan,
          promptVersion: meta.promptVersion,
          model: meta.model || "(unset)",
          attempts: result.attempts,
          selfCheckLog: log,
          output,
          totalScore: output?.total_score ?? null,
          promptTokens: result.promptTokens,
          completionTokens: result.completionTokens,
          latencyMs: result.latencyMs,
        });
        if (!output) return { runId, graded: false, reviewStatus: null };

        const reviewStatus = flagged || result.selfCheckFailed ? "pending_review" : "auto";
        await tx.grading.upsertGrade(submissionId, {
          gradingRunId: runId,
          totalScore: output.total_score,
          reviewStatus,
          teacherScore: null,
          updatedAt: new Date(),
        });
        return { runId, graded: true, reviewStatus };
      });
    },
  };
}
