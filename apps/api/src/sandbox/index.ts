import type { SettingsValues } from "@code-arena/shared";
import { OnlineCompilerRunner } from "./onlinecompiler";
import { SandboxError, type SandboxRunner } from "./types";

export * from "./types";

export function createSandboxRunner(cfg: SettingsValues["sandbox"]): SandboxRunner {
  switch (cfg.provider) {
    case "onlinecompiler":
      return new OnlineCompilerRunner(cfg.apiKey, cfg.baseUrl || undefined);
    case "judge0":
      throw new SandboxError("Judge0 chưa được hỗ trợ — sẽ làm sau", "config");
  }
}
export * from "./driver";
export * from "./function";
