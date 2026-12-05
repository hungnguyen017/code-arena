import { functionSignatureSchema, type FunctionSignature } from "@code-arena/shared";
import { allCompileError, applyDriverVerdicts, driverPrecheck, explainCompileError, wrapWithDriver } from "./driver";
import type { Language, RunTestsResult, SandboxLimits, SandboxRunner, SandboxTest } from "./types";

/** Legacy stdin/stdout assignments (signature = null) can no longer be graded. */
export const LEGACY_ASSIGNMENT_MESSAGE =
  "Bài tập này thuộc dạng cũ (đọc stdin / in stdout) và không còn được hỗ trợ — giảng viên cần khai báo chữ ký hàm cho bài tập.";

/** Read the jsonb column `assignments.signature`; null for legacy assignments or corrupt data. */
export function parseSignature(raw: unknown): FunctionSignature | null {
  const r = functionSignatureSchema.safeParse(raw);
  return r.success ? r.data : null;
}

/**
 * Run the test set for a "write a function" assignment: static check -> attach driver -> sandbox -> turn driver errors into CE.
 * `source` is the student's original code (the driver-wrapped version is never stored anywhere).
 */
export async function runFunctionTests(
  runner: SandboxRunner,
  language: Language,
  signature: FunctionSignature,
  source: string,
  tests: SandboxTest[],
  limits: SandboxLimits,
): Promise<RunTestsResult> {
  const pre = driverPrecheck(language, signature, source);
  if (pre) return allCompileError(pre, tests.map((t) => t.id));
  const { code } = wrapWithDriver(language, signature, source);
  const res = applyDriverVerdicts(await runner.runTests(language, code, tests, limits));
  return { ...res, compileError: explainCompileError(language, signature, res.compileError) };
}
