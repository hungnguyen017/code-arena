import type { LlmConfig } from "./types";

/**
 * Minimal transport for OpenAI-compatible Chat Completions APIs (plain fetch, runs on Workers).
 * - Accumulates token usage across all calls.
 * - 429/5xx/network errors: retry with backoff.
 * - Some models only accept the default temperature: if a 400 mentions temperature, drop this parameter
 *   (and remember it for later calls). Same for response_format json_schema and tool_choice "required".
 */

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolSpec = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ChatRequest = {
  messages: ChatMessage[];
  tools?: ToolSpec[];
  toolChoice?: "auto" | "required" | "none";
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  maxCompletionTokens?: number;
};

export type ChatResponse = {
  content: string | null;
  toolCalls: ToolCall[];
  finishReason: string | null;
  refusal: string | null;
};

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    /** 429: how long to wait (ms) per header/body, if the server says. */
    readonly retryAfterMs?: number,
    /** 429 caused by a daily limit (e.g. OpenRouter "free-models-per-day"). */
    readonly dailyLimit?: boolean,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

/**
 * Read the wait time from a 429 response:
 *  - Retry-After header (seconds or HTTP-date);
 *  - X-RateLimit-Reset header (OpenRouter: epoch ms; also accepts epoch seconds or seconds remaining);
 *  - body OpenRouter `{"error":{"message":"Rate limit exceeded: free-models-per-day…","metadata":{"headers":{"X-RateLimit-Reset":"…"}}}}`.
 * Returns `retryAfterMs` (>= 0) if determinable, `dailyLimit` if the message indicates a daily limit.
 */
export function parseRateLimit(
  headers: { get(name: string): string | null } | null,
  body: string,
  now = Date.now(),
): { retryAfterMs?: number; dailyLimit: boolean } {
  const fromReset = (v: string | null | undefined): number | undefined => {
    if (v === null || v === undefined || String(v).trim() === "") return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) return undefined;
    if (n > 1e12) return Math.max(0, n - now); // epoch ms
    if (n > 1e9) return Math.max(0, n * 1000 - now); // epoch seconds
    return Math.max(0, n * 1000); // seconds remaining
  };
  const fromRetryAfter = (v: string | null | undefined): number | undefined => {
    if (!v) return undefined;
    const n = Number(v);
    if (Number.isFinite(n)) return Math.max(0, n * 1000);
    const t = Date.parse(v);
    return Number.isNaN(t) ? undefined : Math.max(0, t - now);
  };

  let retryAfterMs = fromRetryAfter(headers?.get("retry-after")) ?? fromReset(headers?.get("x-ratelimit-reset"));
  let message = body;
  try {
    const j = JSON.parse(body) as {
      error?: { message?: string; metadata?: { headers?: Record<string, string>; raw?: string } };
    };
    if (j.error?.message) message = `${j.error.message} ${j.error.metadata?.raw ?? ""}`;
    const h = j.error?.metadata?.headers;
    if (retryAfterMs === undefined && h) {
      const get = (k: string) => Object.entries(h).find(([name]) => name.toLowerCase() === k)?.[1];
      retryAfterMs = fromRetryAfter(get("retry-after")) ?? fromReset(get("x-ratelimit-reset"));
    }
  } catch {
    // body is not JSON
  }
  const dailyLimit = /per[-_ ]?day|daily/i.test(message);
  return { retryAfterMs, dailyLimit };
}

export type LlmClientOptions = { timeoutMs: number; retryBackoffMs: number; transientRetries: number };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type RawCompletion = {
  choices?: {
    finish_reason?: string | null;
    message?: { content?: string | null; refusal?: string | null; tool_calls?: ToolCall[] | null };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
};

export class LlmClient {
  promptTokens = 0;
  completionTokens = 0;
  httpCalls = 0;
  /** Parameters the server rejected: not sent again for the rest of this grading run. */
  private dropTemperature = false;
  private jsonObjectFallback = false;
  private noRequiredToolChoice = false;

  constructor(
    private readonly cfg: LlmConfig,
    private readonly opts: LlmClientOptions,
  ) {}

  private buildBody(req: ChatRequest): Record<string, unknown> {
    const body: Record<string, unknown> = { model: this.cfg.model, messages: req.messages };
    if (!this.dropTemperature) body.temperature = this.cfg.temperature;
    if (req.maxCompletionTokens) body.max_completion_tokens = req.maxCompletionTokens;
    if (req.jsonSchema) {
      body.response_format = this.jsonObjectFallback
        ? { type: "json_object" }
        : { type: "json_schema", json_schema: { name: req.jsonSchema.name, strict: true, schema: req.jsonSchema.schema } };
    }
    if (req.tools?.length) {
      body.tools = req.tools;
      let choice = req.toolChoice ?? "auto";
      if (choice === "required" && this.noRequiredToolChoice) choice = "auto";
      body.tool_choice = choice;
    }
    return body;
  }

  async chat(req: ChatRequest): Promise<ChatResponse> {
    const url = `${this.cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    let transient = 0;
    for (;;) {
      const body = this.buildBody(req);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs);
      let status = 0;
      let text = "";
      let headers: Headers | null = null;
      try {
        this.httpCalls++;
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${this.cfg.apiKey}` },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        status = res.status;
        headers = res.headers;
        text = await res.text();
      } catch (e) {
        if (ctrl.signal.aborted) throw new LlmError(`LLM timeout sau ${Math.round(this.opts.timeoutMs / 1000)} s`);
        if (transient < this.opts.transientRetries) {
          await sleep(this.opts.retryBackoffMs * 2 ** transient++);
          continue;
        }
        throw new LlmError(`Lỗi mạng khi gọi LLM: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        clearTimeout(timer);
      }

      if (status >= 200 && status < 300) return this.parse(text);

      if (status === 400) {
        if (!this.dropTemperature && /temperature/i.test(text)) {
          this.dropTemperature = true;
          continue;
        }
        if (req.jsonSchema && !this.jsonObjectFallback && /response_format|json_schema/i.test(text)) {
          this.jsonObjectFallback = true;
          continue;
        }
        if (req.toolChoice === "required" && !this.noRequiredToolChoice && /tool_choice/i.test(text)) {
          this.noRequiredToolChoice = true;
          continue;
        }
      }
      if (status === 429) {
        const rl = parseRateLimit(headers, text);
        // Daily limit / long wait: retrying immediately is pointless, so let the caller pause itself.
        const longWait = rl.dailyLimit || (rl.retryAfterMs !== undefined && rl.retryAfterMs > 30_000);
        if (!longWait && transient < this.opts.transientRetries) {
          await sleep(Math.max(this.opts.retryBackoffMs * 2 ** transient++, rl.retryAfterMs ?? 0));
          continue;
        }
        throw new LlmError(`LLM HTTP 429: ${text.slice(0, 500)}`, 429, rl.retryAfterMs, rl.dailyLimit);
      }
      if (status >= 500 && transient < this.opts.transientRetries) {
        await sleep(this.opts.retryBackoffMs * 2 ** transient++);
        continue;
      }
      throw new LlmError(`LLM HTTP ${status}: ${text.slice(0, 500)}`, status);
    }
  }

  private parse(text: string): ChatResponse {
    let raw: RawCompletion;
    try {
      raw = JSON.parse(text) as RawCompletion;
    } catch {
      throw new LlmError(`Phản hồi LLM không phải JSON: ${text.slice(0, 200)}`);
    }
    this.promptTokens += raw.usage?.prompt_tokens ?? 0;
    this.completionTokens += raw.usage?.completion_tokens ?? 0;
    const choice = raw.choices?.[0];
    if (!choice?.message) throw new LlmError("Phản hồi LLM không có choices[0].message");
    return {
      content: choice.message.content ?? null,
      toolCalls: choice.message.tool_calls ?? [],
      finishReason: choice.finish_reason ?? null,
      refusal: choice.message.refusal ?? null,
    };
  }
}
