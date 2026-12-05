import type { GradingContext, GradingOutput, GradingPlan, PromptVersion } from "@code-arena/shared";
import type { SelfCheckCode } from "./selfcheck";

export type LlmConfig = { baseUrl: string; apiKey: string; model: string; temperature: number };

export type GradeOptions = {
  plan: GradingPlan;
  promptVersion: PromptVersion;
  llm: LlmConfig;
  /** Max regrade attempts when self-check fails (plan C only). */
  maxRetries: number;
  /** Timeout per LLM request (ms). Default 90 000. */
  timeoutMs?: number;
  /** Base wait before retrying on 429/5xx/network errors (ms). Default 1 500. */
  retryBackoffMs?: number;
  /** Max tool-call rounds per grading run (plan C). Default 6. */
  maxToolRounds?: number;
  /** Output token limit per call. Default 6 000. */
  maxCompletionTokens?: number;
};

export type SelfCheckEntry = {
  attempt: number;
  errors: string[];
  /** Error codes parallel to `errors` (same order); see SelfCheckCode. */
  codes?: SelfCheckCode[];
};

/** Error classification so callers (e.g. the experiment workflow) can decide to pause/stop/skip. */
export type GradeErrorKind = "rate_limit" | "auth" | "config" | "other";

export type GradeResult = {
  /**
   * null if the AI never returned valid JSON (matching the schema) on any attempt.
   * If selfCheckFailed = true, this is the last schema-valid output (still violating self-check).
   */
  output: GradingOutput | null;
  /** Number of grading attempts (self-check rounds), not HTTP calls. */
  attempts: number;
  selfCheckLog: SelfCheckEntry[];
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  /** Final error (network, broken JSON, self-check still failing after retries, ...). null = output valid and passed self-check. */
  error: string | null;
  /** true if the final output still violates self-check (regrade attempts exhausted). */
  selfCheckFailed: boolean;
  /** Names of tools the AI called, in order (plan C). */
  toolCalls?: string[];
  /** Number of HTTP calls to the LLM (including retries). */
  llmCalls?: number;
  /** Only when the error comes from the LLM call/config (not set for self-check violations). */
  errorKind?: GradeErrorKind;
  /** When errorKind = "rate_limit": how long to wait (ms) per Retry-After / X-RateLimit-Reset header, if present. */
  retryAfterMs?: number;
  /** When errorKind = "rate_limit": daily limit (e.g. OpenRouter free-models-per-day). */
  dailyLimit?: boolean;
};

export type { GradingContext };
