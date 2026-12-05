import type { GradingContext, GradingOutput, GradingPlan, PromptVersion } from "@code-arena/shared";

export type LlmConfig = { baseUrl: string; apiKey: string; model: string; temperature: number };

export type GradeOptions = {
  plan: GradingPlan;
  promptVersion: PromptVersion;
  llm: LlmConfig;
  /** Số lần chấm lại tối đa khi self-check thất bại (chỉ plan C). */
  maxRetries: number;
  /** Timeout mỗi request LLM (ms). Mặc định 90 000. */
  timeoutMs?: number;
  /** Thời gian chờ cơ sở trước khi thử lại khi gặp 429/5xx/lỗi mạng (ms). Mặc định 1 500. */
  retryBackoffMs?: number;
  /** Số vòng gọi tool tối đa trong một lần chấm (plan C). Mặc định 6. */
  maxToolRounds?: number;
  /** Giới hạn token output mỗi lần gọi. Mặc định 6 000. */
  maxCompletionTokens?: number;
};

export type SelfCheckEntry = { attempt: number; errors: string[] };

export type GradeResult = {
  /**
   * null nếu AI không trả được JSON hợp lệ (đúng schema) ở bất kỳ lần thử nào.
   * Nếu selfCheckFailed = true thì đây là output hợp lệ về schema cuối cùng (vẫn vi phạm self-check).
   */
  output: GradingOutput | null;
  /** Số lần chấm (vòng self-check), không phải số HTTP call. */
  attempts: number;
  selfCheckLog: SelfCheckEntry[];
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  /** Lỗi cuối cùng (mạng, JSON hỏng, self-check vẫn sai sau khi hết lượt…). null = output hợp lệ và qua self-check. */
  error: string | null;
  /** true nếu output cuối vẫn vi phạm self-check (đã hết lượt chấm lại). */
  selfCheckFailed: boolean;
  /** Tên các tool AI đã gọi, theo thứ tự (plan C). */
  toolCalls?: string[];
  /** Số HTTP call tới LLM (kể cả retry). */
  llmCalls?: number;
};

export type { GradingContext };
