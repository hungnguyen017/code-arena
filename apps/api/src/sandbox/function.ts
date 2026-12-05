import { functionSignatureSchema, type FunctionSignature } from "@code-arena/shared";
import { allCompileError, applyDriverVerdicts, driverPrecheck, explainCompileError, wrapWithDriver } from "./driver";
import type { Language, RunTestsResult, SandboxLimits, SandboxRunner, SandboxTest } from "./types";

/** Bài tập cũ kiểu stdin/stdout (signature = null) không còn chấm được. */
export const LEGACY_ASSIGNMENT_MESSAGE =
  "Bài tập này thuộc dạng cũ (đọc stdin / in stdout) và không còn được hỗ trợ — giảng viên cần khai báo chữ ký hàm cho bài tập.";

/** Đọc cột jsonb `assignments.signature`; null nếu bài cũ hoặc dữ liệu hỏng. */
export function parseSignature(raw: unknown): FunctionSignature | null {
  const r = functionSignatureSchema.safeParse(raw);
  return r.success ? r.data : null;
}

/**
 * Chạy bộ test cho bài "viết hàm": kiểm tra tĩnh → ghép driver → sandbox → chuyển lỗi driver thành CE.
 * `source` là code gốc của sinh viên (không lưu bản đã ghép driver ở đâu cả).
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
