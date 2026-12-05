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
  /** Lỗi biên dịch (nếu có) — khi đó mọi test đều CE. */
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

/** Môi trường chạy code cô lập. Đổi provider (onlinecompiler.io ↔ Judge0) không ảnh hưởng phần còn lại. */
export interface SandboxRunner {
  /** Chạy bài nộp với bộ test, trả verdict từng test. */
  runTests(language: Language, source: string, tests: SandboxTest[], limits: SandboxLimits): Promise<RunTestsResult>;
  /** Chạy một lần với stdin (dùng cho "Chạy thử" và kiểm tra kết nối). */
  runOnce(language: Language, source: string, stdin: string, limits: SandboxLimits): Promise<RunOnceResult>;
}

/** Lỗi cấu hình / kết nối sandbox (sai key, hết quota, mạng) — không phải lỗi của bài nộp. */
export class SandboxError extends Error {
  constructor(
    message: string,
    readonly kind: "config" | "quota" | "unavailable" | "bad_request",
  ) {
    super(message);
    this.name = "SandboxError";
  }
}
