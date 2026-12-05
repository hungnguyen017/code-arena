import type { LlmConfig } from "./types";

/**
 * Transport tối giản cho API OpenAI-compatible Chat Completions (fetch thuần, chạy được trên Workers).
 * - Cộng dồn token usage qua mọi lần gọi.
 * - 429/5xx/lỗi mạng: thử lại có backoff.
 * - Một số model chỉ nhận temperature mặc định → nếu 400 nhắc tới temperature thì bỏ tham số này
 *   (và nhớ cho các lần gọi sau). Tương tự cho response_format json_schema và tool_choice "required".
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
  ) {
    super(message);
    this.name = "LlmError";
  }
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
  /** Các tham số đã bị server từ chối → không gửi nữa trong phần còn lại của lần chấm. */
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
      try {
        this.httpCalls++;
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${this.cfg.apiKey}` },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        status = res.status;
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
      if ((status === 429 || status >= 500) && transient < this.opts.transientRetries) {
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
