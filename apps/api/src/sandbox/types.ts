export type Language = "cpp" | "python";
export type Verdict = "AC" | "WA" | "TLE" | "MLE" | "RE" | "CE";

export type SandboxLimits = { timeLimitMs: number; memoryLimitMb: number };

export type SandboxTest = { id: string; input: string; expectedOutput: string };

export type TestRunResult = {
  testId: string;
  verdict: Verdict;
  timeMs: number | null;
  memoryKb: number | null;
  stdout: string;
  stderr: string;
};

export type RunTestsResult = {
  /** Compile error (if any) — in that case every test is CE. */
  compileError: string | null;
  tests: TestRunResult[];
};

export type RunOnceResult = {
  verdict: Verdict | "OK";
  stdout: string;
  stderr: string;
  timeMs: number | null;
  memoryKb: number | null;
};

/** Isolated code execution environment. Switching provider (onlinecompiler.io <-> Judge0) does not affect the rest of the system. */
export interface SandboxRunner {
  /** Run a submission against a test set and return a verdict per test. */
  runTests(language: Language, source: string, tests: SandboxTest[], limits: SandboxLimits): Promise<RunTestsResult>;
  /** Run once with stdin (used for "Run" and connectivity checks). */
  runOnce(language: Language, source: string, stdin: string, limits: SandboxLimits): Promise<RunOnceResult>;
}

/** Sandbox configuration / connection error (bad key, quota exhausted, network) — not a fault of the submission. */
export class SandboxError extends Error {
  constructor(
    message: string,
    readonly kind: "config" | "quota" | "unavailable" | "bad_request",
  ) {
    super(message);
    this.name = "SandboxError";
  }
}
