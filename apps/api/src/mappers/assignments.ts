import type {
  AssignmentDetail,
  AssignmentInput,
  AssignmentSummary,
  FunctionSignature,
  Language,
  RubricCriterion,
  RubricLevel,
  StarterCode,
  TestCase,
} from "@code-arena/shared";
import type { AssignmentRow, AssignmentValues, RubricRow, RubricValues, SubmissionRow, TestCaseRow, TestCaseValues } from "../repositories";
import { parseSignature } from "../sandbox/function";

/** jsonb rubric levels; rows created before levels existed may hold null. */
export const rubricLevels = (r: Pick<RubricRow, "levels">): RubricLevel[] => (r.levels as RubricLevel[] | null) ?? [];

export function toTestCase(t: TestCaseRow): TestCase {
  return { id: t.id, ord: t.ord, input: t.input, expectedOutput: t.expectedOutput, isSample: t.isSample, note: t.note };
}

export function toRubricCriterion(r: RubricRow): RubricCriterion {
  return {
    id: r.id,
    ord: r.ord,
    key: r.key,
    name: r.name,
    description: r.description,
    maxPoints: r.maxPoints,
    levels: rubricLevels(r),
  };
}

/** Rubric as used by grading (AI context, grade views). */
export const toGradingRubric = (r: RubricRow) => ({
  key: r.key,
  name: r.name,
  description: r.description,
  maxPoints: r.maxPoints,
  levels: rubricLevels(r),
});
export type GradingRubric = ReturnType<typeof toGradingRubric>[];

/** Keeps templates only for the assignment's languages, with LF line endings. */
export function normalizeStarterCode(starter: StarterCode | undefined, languages: Language[]): StarterCode {
  const out: StarterCode = {};
  for (const lang of languages) {
    const t = starter?.[lang];
    if (t !== undefined && t.trim() !== "") out[lang] = t.replace(/\r\n?/g, "\n");
  }
  return out;
}

/** Teachers see every test case and the reference solution; students only sample tests. */
export function toAssignmentDetail(a: AssignmentRow, tests: TestCaseRow[], rubric: RubricRow[], teacher: boolean): AssignmentDetail {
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
    testCases: visible.map(toTestCase),
    hiddenTestCount: tests.filter((t) => !t.isSample).length,
    rubric: rubric.map(toRubricCriterion),
    // Students need the template too (editor starts from it).
    starterCode: (a.starterCode as StarterCode | null) ?? {},
  };
}

export function toAssignmentSummary(
  a: AssignmentRow,
  counts: { testCases: number; submissions: number },
  myLatest: Pick<SubmissionRow, "id" | "status" | "verdict"> | undefined,
): AssignmentSummary {
  return {
    id: a.id,
    code: a.code,
    title: a.title,
    languages: a.languages,
    deadlineAt: a.deadlineAt?.toISOString() ?? null,
    gradingStatus: a.gradingStatus,
    testCaseCount: counts.testCases,
    submissionCount: counts.submissions,
    myLatest: myLatest ? { id: myLatest.id, status: myLatest.status, verdict: myLatest.verdict } : null,
  };
}

// ---------- input -> row values ----------

export function toAssignmentValues(input: AssignmentInput): Omit<AssignmentValues, "createdBy"> {
  return {
    code: input.code,
    title: input.title,
    statementMd: input.statementMd,
    // Keep the teacher's order (first language = editor default). Starter code is always templateFor(signature, language).
    languages: input.languages,
    signature: input.signature,
    starterCode: normalizeStarterCode(input.starterCode, input.languages),
    referenceSolution: input.referenceSolution,
    timeLimitMs: input.timeLimitMs,
    memoryLimitMb: input.memoryLimitMb,
    deadlineAt: input.deadlineAt ? new Date(input.deadlineAt) : null,
  };
}

export const toTestCaseValues = (assignmentId: string, t: AssignmentInput["testCases"][number], ord: number): TestCaseValues => ({
  assignmentId,
  ord,
  input: t.input,
  expectedOutput: t.expectedOutput,
  isSample: t.isSample,
  note: t.note ?? null,
});

/** Levels are stored sorted by points ascending. */
export const toRubricValues = (assignmentId: string, r: AssignmentInput["rubric"][number], ord: number): RubricValues => ({
  assignmentId,
  ord,
  key: r.key,
  name: r.name,
  description: r.description,
  maxPoints: r.maxPoints,
  levels: [...r.levels].sort((x, y) => x.points - y.points),
});
