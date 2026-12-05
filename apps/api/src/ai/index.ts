import { runHarness } from "./harness";
import type { GradeOptions, GradeResult, GradingContext } from "./types";

export * from "./types";
export {
  checkGradingOutput,
  checkGradingOutputDetailed,
  type SelfCheckCode,
  type SelfCheckIssue,
  type SelfCheckOptions,
} from "./selfcheck";
export { LlmError, parseRateLimit } from "./llm";
export { buildGradingJsonSchema, parseGradingOutput } from "./schema";
export { SYSTEM_PROMPTS, buildUserMessage, numberLines } from "./prompts";
export { TOOL_NAMES, TOOL_SPECS, executeTool } from "./tools";

/**
 * AI Harness (Nhóm 1.2): chấm một bài nộp theo plan A/B/C.
 * Không bao giờ throw — lỗi nằm trong `error`; `output` có thể khác null ngay cả khi `selfCheckFailed`.
 */
export function gradeSubmission(ctx: GradingContext, opts: GradeOptions): Promise<GradeResult> {
  return runHarness(ctx, opts);
}
