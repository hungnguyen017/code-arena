import { mergeSubmission, type Language, type LineRange, type RunResult, type StarterCode, type SubmissionDetail, type SubmissionListItem, type TestRunView } from "@code-arena/shared";
import { AppError, badRequest, forbidden, notFound } from "../lib/errors";
import { toCodeMetrics, toSubmissionDetail, toSubmissionListItem, toTestRunView } from "../mappers/submissions";
import type { AssignmentRow, Repositories } from "../repositories";
import { createSandboxRunner, LEGACY_ASSIGNMENT_MESSAGE, parseSignature, runFunctionTests, SandboxError } from "../sandbox";
import type { User } from "../types";
import type { GradingService } from "./grading";
import type { SettingsService } from "./settings";

type CodeInput = { language: Language; sourceCode: string };

/**
 * Applies the assignment's starter template (if any) to submitted code: verifies locked parts and rebuilds the file.
 * Returns the code to run/store plus the student's line ranges (null without a template).
 */
export function applyStarter(
  starterCode: StarterCode | null | undefined,
  language: Language,
  sourceCode: string,
): { sourceCode: string; editableRanges: LineRange[] | null } {
  const template = starterCode?.[language];
  if (!template) return { sourceCode, editableRanges: null };
  const merged = mergeSubmission(template, sourceCode);
  if (!merged.ok) throw badRequest("invalid_starter_regions", { message: merged.error });
  return { sourceCode: merged.value.code, editableRanges: merged.value.ranges };
}

function assertLanguageAllowed(assignment: Pick<AssignmentRow, "languages">, language: Language) {
  if (!assignment.languages.includes(language)) throw badRequest("language_not_allowed", { allowed: assignment.languages });
}

export type SubmissionService = ReturnType<typeof createSubmissionService>;

export function createSubmissionService(repos: Repositories, settings: SettingsService, grading: GradingService, env: Env) {
  return {
    /** Saves the submission, then starts the judge workflow (a failed start marks the submission as error). */
    async submit(assignmentId: string, user: User, body: CodeInput): Promise<{ id: string }> {
      const assignment = await repos.assignments.findById(assignmentId);
      if (!assignment) throw notFound();
      assertLanguageAllowed(assignment, body.language);
      // Teachers can always submit (to check the model solution).
      if (user.role !== "teacher" && assignment.deadlineAt && assignment.deadlineAt.getTime() < Date.now()) {
        throw forbidden("deadline_passed");
      }

      const { sourceCode, editableRanges } = applyStarter(assignment.starterCode as StarterCode | null, body.language, body.sourceCode);

      const id = await repos.submissions.insert({
        assignmentId: assignment.id,
        studentId: user.id,
        language: body.language,
        sourceCode,
        editableRanges,
        status: "queued",
      });
      try {
        await env.JUDGE_WORKFLOW.create({ id, params: { submissionId: id } });
      } catch (err) {
        console.error("cannot start judge workflow", err);
        await repos.submissions.markError(id, `không khởi động được workflow chấm: ${String(err)}`.slice(0, 1000));
      }
      return { id };
    },

    /** Dry run with sample tests; saves nothing. stdout = function return value (normalized), stderr = student prints / errors. */
    async dryRun(assignmentId: string, body: CodeInput): Promise<RunResult> {
      const assignment = await repos.assignments.findById(assignmentId);
      if (!assignment) throw notFound();
      assertLanguageAllowed(assignment, body.language);
      const samples = await repos.assignments.listSampleTestCases(assignmentId);
      if (samples.length === 0) throw badRequest("no_sample_tests");
      const { sourceCode } = applyStarter(assignment.starterCode as StarterCode | null, body.language, body.sourceCode);
      const signature = parseSignature(assignment.signature);
      if (!signature) throw badRequest("legacy_assignment", { message: LEGACY_ASSIGNMENT_MESSAGE });

      try {
        const runner = createSandboxRunner(await settings.get("sandbox"));
        const res = await runFunctionTests(
          runner,
          body.language,
          signature,
          sourceCode,
          samples.map((t) => ({ id: t.id, input: t.input, expectedOutput: t.expectedOutput })),
          { timeLimitMs: assignment.timeLimitMs, memoryLimitMb: assignment.memoryLimitMb },
        );
        const byId = new Map(res.tests.map((r) => [r.testId, r]));
        const tests: TestRunView[] = samples.map((t) => {
          const r = byId.get(t.id);
          return {
            testCaseId: t.id,
            ord: t.ord,
            isSample: true,
            verdict: r?.verdict ?? "RE",
            timeMs: r?.timeMs ?? null,
            memoryKb: r?.memoryKb ?? null,
            input: t.input,
            expectedOutput: t.expectedOutput,
            stdout: r?.stdout ?? "",
            stderr: r?.stderr ?? "",
          };
        });
        return { compileError: res.compileError, tests };
      } catch (err) {
        if (err instanceof SandboxError) throw new AppError(502, "sandbox_error", { message: err.message });
        throw err;
      }
    },

    /** Owner or teacher (others get 404). Students only see I/O of sample tests. */
    async get(id: string, user: User): Promise<SubmissionDetail> {
      const isTeacher = user.role === "teacher";
      const row = await repos.submissions.findWithStudent(id);
      if (!row || (!isTeacher && row.sub.studentId !== user.id)) throw notFound();
      const { sub, student } = row;

      const tests = (await repos.submissions.listTestRuns(id)).map(({ run, tc }) => toTestRunView(run, tc, isTeacher || tc.isSample));
      const metrics = toCodeMetrics(await repos.submissions.findCodeMetrics(id));
      const grade = await grading.viewFor(id, await grading.loadRubric(sub.assignmentId), isTeacher);
      return toSubmissionDetail(sub, student, tests, metrics, grade);
    },

    /** Teachers see all submissions, students only their own. Newest first. */
    async list(assignmentId: string, user: User): Promise<SubmissionListItem[]> {
      if (!(await repos.assignments.exists(assignmentId))) throw notFound();
      const rows = await repos.submissions.listForAssignment(assignmentId, user.role === "teacher" ? undefined : user.id);
      // Sorted newest first, so the first time a student appears is that student's latest submission.
      const seen = new Set<string>();
      return rows.map((r) => {
        const isLatest = !seen.has(r.studentId);
        seen.add(r.studentId);
        return toSubmissionListItem(r, isLatest);
      });
    },
  };
}
