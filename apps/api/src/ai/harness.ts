import type { GradingContext, GradingOutput } from "@code-arena/shared";
import { type ChatMessage, LlmClient, LlmError } from "./llm";
import { SYSTEM_PROMPTS, buildRetryMessage, buildUserMessage } from "./prompts";
import { GRADING_SCHEMA_NAME, buildGradingJsonSchema, parseGradingOutput } from "./schema";
import { checkGradingOutputDetailed, type SelfCheckIssue } from "./selfcheck";
import { TOOL_NAMES, TOOL_SPECS, executeTool } from "./tools";
import type { GradeOptions, GradeResult } from "./types";

const DEFAULTS = { timeoutMs: 90_000, retryBackoffMs: 1_500, maxToolRounds: 6, maxCompletionTokens: 6_000 };
const TRANSIENT_RETRIES = 2;

class HarnessError extends Error {
  constructor(
    message: string,
    readonly kind: "config" | "other" = "other",
  ) {
    super(message);
  }
}

/** Classify LLM call errors: 429 -> rate_limit; 401/403 -> auth; 402/404 (out of credit, model not found) -> config. */
function classify(e: unknown): Pick<GradeResult, "errorKind" | "retryAfterMs" | "dailyLimit"> {
  if (e instanceof LlmError) {
    if (e.status === 429) return { errorKind: "rate_limit", retryAfterMs: e.retryAfterMs, dailyLimit: e.dailyLimit };
    if (e.status === 401 || e.status === 403) return { errorKind: "auth" };
    if (e.status === 402 || e.status === 404) return { errorKind: "config" };
    return { errorKind: "other" };
  }
  if (e instanceof HarnessError) return { errorKind: e.kind };
  return { errorKind: "other" };
}

type Run = {
  ctx: GradingContext;
  opts: GradeOptions & typeof DEFAULTS;
  client: LlmClient;
  result: GradeResult;
  jsonSchema: { name: string; schema: Record<string, unknown> };
};

/**
 * Grade one submission using plan A/B/C. Never throws: all errors are reported in result.error.
 */
export async function runHarness(ctx: GradingContext, options: GradeOptions): Promise<GradeResult> {
  const started = Date.now();
  const result: GradeResult = {
    output: null,
    attempts: 0,
    selfCheckLog: [],
    promptTokens: 0,
    completionTokens: 0,
    latencyMs: 0,
    error: null,
    selfCheckFailed: false,
    toolCalls: [],
    llmCalls: 0,
  };
  let client: LlmClient | null = null;
  try {
    const opts = {
      ...options,
      timeoutMs: options.timeoutMs ?? DEFAULTS.timeoutMs,
      retryBackoffMs: options.retryBackoffMs ?? DEFAULTS.retryBackoffMs,
      maxToolRounds: options.maxToolRounds ?? DEFAULTS.maxToolRounds,
      maxCompletionTokens: options.maxCompletionTokens ?? DEFAULTS.maxCompletionTokens,
    };
    if (!ctx.rubric.length) throw new HarnessError("Rubric trống — không thể chấm.", "config");
    if (!opts.llm.baseUrl || !opts.llm.model) throw new HarnessError("Chưa cấu hình LLM (base URL / model).", "config");
    client = new LlmClient(opts.llm, {
      timeoutMs: opts.timeoutMs,
      retryBackoffMs: opts.retryBackoffMs,
      transientRetries: TRANSIENT_RETRIES,
    });
    const run: Run = {
      ctx,
      opts,
      client,
      result,
      jsonSchema: { name: GRADING_SCHEMA_NAME, schema: buildGradingJsonSchema(ctx) },
    };
    if (opts.plan === "C") await runPlanC(run);
    else await runSingleShot(run);
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e);
    const k = classify(e);
    result.errorKind = k.errorKind;
    if (k.retryAfterMs !== undefined) result.retryAfterMs = k.retryAfterMs;
    if (k.dailyLimit) result.dailyLimit = true;
  } finally {
    if (client) {
      result.promptTokens = client.promptTokens;
      result.completionTokens = client.completionTokens;
      result.llmCalls = client.httpCalls;
    }
    result.latencyMs = Date.now() - started;
  }
  return result;
}

function initialMessages(run: Run): ChatMessage[] {
  return [
    { role: "system", content: SYSTEM_PROMPTS[run.opts.promptVersion] },
    { role: "user", content: buildUserMessage(run.ctx, run.opts.plan) },
  ];
}

function summarize(errors: string[]): string {
  const head = errors.slice(0, 3).join(" | ");
  return errors.length > 3 ? `${head} | (+${errors.length - 3} lỗi khác)` : head;
}

/**
 * Plan A (v1: statement + code) and plan B (v2: adds test results + code metrics), single call.
 * No regrading; self-check still runs to record violations for the experiment report.
 * Plagiarism/viva rules are skipped because the AI is not given Group 1.1 data.
 */
async function runSingleShot(run: Run): Promise<void> {
  const { result } = run;
  result.attempts = 1;
  const res = await run.client.chat({
    messages: initialMessages(run),
    jsonSchema: run.jsonSchema,
    maxCompletionTokens: run.opts.maxCompletionTokens,
  });
  const content = finalContent(res);
  const parsed = parseGradingOutput(content);
  if (!parsed.ok) {
    result.selfCheckLog.push({ attempt: 1, errors: [parsed.error], codes: ["schema"] });
    throw new HarnessError(`Output AI không hợp lệ: ${parsed.error}`);
  }
  const issues = checkGradingOutputDetailed(run.ctx, parsed.output, { plagiarism: false });
  const errors = issues.map((i) => i.message);
  result.selfCheckLog.push({ attempt: 1, errors, codes: issues.map((i) => i.code) });
  result.output = parsed.output;
  if (errors.length) {
    result.selfCheckFailed = true;
    result.error = `Self-check vi phạm (plan ${run.opts.plan} không chấm lại): ${summarize(errors)}`;
  }
}

function finalContent(res: { content: string | null; finishReason: string | null; refusal: string | null }): string {
  if (res.refusal) throw new HarnessError(`Model từ chối: ${res.refusal}`);
  if (res.finishReason === "length") throw new HarnessError("Output bị cắt do vượt max_completion_tokens.");
  if (!res.content?.trim()) throw new HarnessError("Model không trả nội dung.");
  return res.content;
}

/**
 * Plan C (v3: full harness): tool calling -> JSON -> self-check -> send errors back and regrade (up to maxRetries times).
 */
async function runPlanC(run: Run): Promise<void> {
  const { ctx, result } = run;
  const messages = initialMessages(run);
  const called = new Set<string>();
  let lastErrors: string[] = [];
  const maxAttempts = Math.max(0, Math.floor(run.opts.maxRetries)) + 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    result.attempts = attempt;
    const content = await toolLoop(run, messages, called, attempt === 1);
    messages.push({ role: "assistant", content });

    const parsed = parseGradingOutput(content);
    let issues: SelfCheckIssue[];
    if (parsed.ok) {
      result.output = parsed.output;
      issues = checkGradingOutputDetailed(ctx, parsed.output);
    } else {
      issues = [{ code: "schema", message: `Output không hợp lệ: ${parsed.error}` }];
    }
    const missing = TOOL_NAMES.filter((t) => !called.has(t));
    if (missing.length)
      issues.push({
        code: "tools",
        message: `Chưa gọi tool ${missing.join(", ")} trước khi kết luận; phải đọc dữ liệu thật rồi mới chấm.`,
      });
    const errors = issues.map((i) => i.message);

    result.selfCheckLog.push({ attempt, errors, codes: issues.map((i) => i.code) });
    lastErrors = errors;
    if (!errors.length) {
      result.selfCheckFailed = false;
      result.error = null;
      return;
    }
    if (attempt < maxAttempts) messages.push({ role: "user", content: buildRetryMessage(errors) });
  }

  if (result.output) {
    // Keep the latest schema-valid output for manual teacher review; mark self-check as failed.
    result.selfCheckFailed = true;
    result.error = `Self-check vẫn sai sau ${result.attempts} lần chấm: ${summarize(lastErrors)}`;
  } else {
    result.error = `AI không trả JSON hợp lệ sau ${result.attempts} lần chấm: ${summarize(lastErrors)}`;
  }
}

/** Call the model and run tools locally until it returns final content. Returns the content. */
async function toolLoop(run: Run, messages: ChatMessage[], called: Set<string>, firstAttempt: boolean): Promise<string> {
  for (let round = 0; ; round++) {
    const capped = round >= run.opts.maxToolRounds;
    const toolChoice = capped ? "none" : firstAttempt && round === 0 ? "required" : "auto";
    const res = await run.client.chat({
      messages,
      tools: TOOL_SPECS,
      toolChoice,
      jsonSchema: run.jsonSchema,
      maxCompletionTokens: run.opts.maxCompletionTokens,
    });
    if (res.toolCalls.length) {
      if (capped) throw new HarnessError(`Model vẫn gọi tool sau ${run.opts.maxToolRounds} vòng.`);
      messages.push({ role: "assistant", content: res.content, tool_calls: res.toolCalls });
      for (const call of res.toolCalls) {
        const name = call.function?.name ?? "";
        called.add(name);
        run.result.toolCalls?.push(name);
        messages.push({ role: "tool", tool_call_id: call.id, content: executeTool(run.ctx, name) });
      }
      continue;
    }
    return finalContent(res);
  }
}

export type { GradingOutput };
