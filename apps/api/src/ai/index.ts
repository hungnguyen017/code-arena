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
 * AI Harness (Group 1.2): grades one submission using plan A/B/C.
 * Never throws: errors are reported in `error`; `output` may be non-null even when `selfCheckFailed`.
 */
export function gradeSubmission(ctx: GradingContext, opts: GradeOptions): Promise<GradeResult> {
  return runHarness(ctx, opts);
}
