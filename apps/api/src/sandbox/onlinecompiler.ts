import {
  SandboxError,
  type Language,
  type RunOnceResult,
  type RunTestsResult,
  type SandboxLimits,
  type SandboxRunner,
  type SandboxTest,
  type Verdict,
} from "./types";

const COMPILERS: Record<Language, string> = { cpp: "g++-15", python: "python-3.14" };

/** The free plan allows at most 32 tests per request. */
const MAX_TESTS_PER_REQUEST = 32;

type OcVerdict =
  | "accepted"
  | "wrong_answer"
  | "time_limit_exceeded"
  | "memory_limit_exceeded"
  | "output_limit_exceeded"
  | "runtime_error"
  | "compilation_error"
  | "internal_error"
  | "checker_error"
  | "problem_error"
  | "skipped";

type OcTestResult = {
  verdict: OcVerdict;
  time?: string;
  memory?: string;
  exit_code?: number;
  output?: string;
  error?: string;
};

type OcRunTestsResponse = { compile_error: string | null; tests: OcTestResult[] };

type OcRunCodeResponse = {
  output: string;
  error: string;
  status: "success" | "error";
  exit_code: number;
  signal: number | null;
  time: string;
  memory: string;
};

function mapVerdict(v: OcVerdict): Verdict {
  switch (v) {
    case "accepted":
      return "AC";
    case "wrong_answer":
    case "output_limit_exceeded":
      return "WA";
    case "time_limit_exceeded":
      return "TLE";
    case "memory_limit_exceeded":
      return "MLE";
    case "compilation_error":
      return "CE";
    case "runtime_error":
      return "RE";
    default:
      // internal_error, skipped, checker_error, problem_error: service-side errors, not the submission's fault.
      throw new SandboxError(`sandbox returned verdict "${v}"`, "unavailable");
  }
}

const seconds = (ms: number) => Math.max(0.1, Math.min(30, ms / 1000));
const toMs = (s: string | undefined) => (s === undefined || s === "" ? null : Math.round(Number(s) * 1000));
const toKb = (s: string | undefined) => (s === undefined || s === "" ? null : Math.round(Number(s)));

export class OnlineCompilerRunner implements SandboxRunner {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = "https://api.onlinecompiler.io",
  ) {
    if (!apiKey) throw new SandboxError("onlinecompiler.io API key chưa được cấu hình", "config");
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl.replace(/\/$/, "")}${path}`, {
        method: "POST",
        headers: { Authorization: this.apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new SandboxError(`không kết nối được onlinecompiler.io: ${String(err)}`, "unavailable");
    }
    if (res.ok) return (await res.json()) as T;

    const text = await res.text();
    // A wrong key returns 404 with "Invalid or inactive API key" (not 401).
    if (res.status === 401 || res.status === 403 || /api key/i.test(text)) {
      throw new SandboxError("API key onlinecompiler.io không hợp lệ", "config");
    }
    if (res.status === 429) throw new SandboxError("vượt giới hạn onlinecompiler.io (429)", "quota");
    if (res.status === 400 || res.status === 422) {
      throw new SandboxError(`request không hợp lệ: ${text.slice(0, 300)}`, "bad_request");
    }
    throw new SandboxError(`onlinecompiler.io lỗi ${res.status}: ${text.slice(0, 300)}`, "unavailable");
  }

  async runTests(
    language: Language,
    source: string,
    tests: SandboxTest[],
    limits: SandboxLimits,
  ): Promise<RunTestsResult> {
    const results: RunTestsResult = { compileError: null, tests: [] };

    for (let i = 0; i < tests.length; i += MAX_TESTS_PER_REQUEST) {
      const batch = tests.slice(i, i + MAX_TESTS_PER_REQUEST);
      const res = await this.post<OcRunTestsResponse>("/api/run-tests/", {
        compiler: COMPILERS[language],
        code: source,
        tests: batch.map((t) => ({ input: t.input, expected_output: t.expectedOutput })),
        time_limit: seconds(limits.timeLimitMs),
        memory_limit: limits.memoryLimitMb,
        checker: "trim",
        stop_on_failure: false,
      });
      if (res.tests.length !== batch.length) {
        throw new SandboxError(`expected ${batch.length} results, got ${res.tests.length}`, "unavailable");
      }
      results.compileError ??= res.compile_error;
      res.tests.forEach((r, j) => {
        results.tests.push({
          testId: batch[j]!.id,
          // Compile error: the service marks every test "skipped" -> treat as CE.
          verdict: res.compile_error ? "CE" : mapVerdict(r.verdict),
          timeMs: toMs(r.time),
          memoryKb: toKb(r.memory),
          stdout: r.output ?? "",
          stderr: r.error ?? "",
        });
      });
      // Compile error -> later batches are CE too; skip them to save quota.
      if (results.compileError) {
        for (const t of tests.slice(i + batch.length)) {
          results.tests.push({ testId: t.id, verdict: "CE", timeMs: null, memoryKb: null, stdout: "", stderr: "" });
        }
        break;
      }
    }
    return language === "python" ? pythonSyntaxErrorAsCE(results) : results;
  }

  async runOnce(language: Language, source: string, stdin: string, limits: SandboxLimits): Promise<RunOnceResult> {
    const r = await this.post<OcRunCodeResponse>("/api/run-code-sync/", {
      compiler: COMPILERS[language],
      code: source,
      input: stdin,
      time_limit: seconds(limits.timeLimitMs),
      memory_limit: limits.memoryLimitMb,
    });
    return {
      verdict: classifyRunOnce(r),
      stdout: r.output,
      stderr: r.error,
      timeMs: toMs(r.time),
      memoryKb: toKb(r.memory),
    };
  }
}

/** run-code-sync has no verdict: infer it from the exit code (verified against the real API). */
function classifyRunOnce(r: OcRunCodeResponse): RunOnceResult["verdict"] {
  if (r.status === "success" && r.exit_code === 0) return "OK";
  if (r.exit_code === 124) return "TLE";
  if (r.exit_code === 137) return "MLE";
  // Compile error: the program never ran, so time = 0 and memory = 0.
  if (Number(r.time) === 0 && Number(r.memory) === 0) return "CE";
  // Python has no separate compile step: treat a syntax error as CE.
  if (/\b(SyntaxError|IndentationError|TabError)\b/.test(r.error)) return "CE";
  return "RE";
}

/**
 * run-tests returns `runtime_error` for Python syntax errors (Python has no separate compile step).
 * If every test is RE because of SyntaxError/IndentationError/TabError (no Traceback) -> treat as CE.
 */
function pythonSyntaxErrorAsCE(res: RunTestsResult): RunTestsResult {
  if (res.compileError || res.tests.length === 0) return res;
  const isSyntax = (stderr: string) =>
    !stderr.includes("Traceback (most recent call last)") && /\b(SyntaxError|IndentationError|TabError)\b/.test(stderr);
  if (!res.tests.every((t) => t.verdict === "RE" && isSyntax(t.stderr))) return res;
  return { compileError: res.tests[0]!.stderr, tests: res.tests.map((t) => ({ ...t, verdict: "CE" as const })) };
}
