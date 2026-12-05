import { teacherEmailList } from "./roles";
import {
  secretFields,
  settingsDefaults,
  settingsSchemas,
  type MaskedSecret,
  type PublicSettings,
  type SettingsSection,
  type SettingsTestResult,
  type SettingsValues,
} from "@code-arena/shared";
import { decryptSecret, encryptSecret, isEncrypted } from "../lib/secrets";
import type { Repositories } from "../repositories";
import { createSandboxRunner, SandboxError } from "../sandbox";

/**
 * Secrets come from environment variables when the DB has none (handy for dev / bootstrap).
 * Values in Settings always take precedence.
 */
function envSecretFallback(env: Env, section: SettingsSection, field: string): string {
  if (section === "sandbox" && field === "apiKey") return env.ONLINECOMPILER_API_KEY ?? "";
  return "";
}

const secretsOf = (section: SettingsSection) => secretFields[section] as readonly string[];

function mask(secret: string, source: "db" | "env"): MaskedSecret {
  if (!secret) return { set: false, hint: null, source: null };
  return { set: true, hint: secret.length > 8 ? `…${secret.slice(-4)}` : "…", source };
}

const HELLO = {
  python: { source: 'name = input()\nprint(f"Hello, {name}!")', stdin: "Code Arena", expected: "Hello, Code Arena!" },
  cpp: {
    source: '#include <iostream>\n#include <string>\nint main(){std::string s; std::getline(std::cin, s); std::cout << "Hello, " << s << "!\\n";}',
    stdin: "Code Arena",
    expected: "Hello, Code Arena!",
  },
} as const;

export type SettingsService = ReturnType<typeof createSettingsService>;

export function createSettingsService(repos: Repositories, env: Env) {
  /** Reads one settings group, with secrets decrypted and merged with defaults. */
  async function get<K extends SettingsSection>(section: K): Promise<SettingsValues[K]> {
    const raw = await repos.settings.read(section);
    const merged: Record<string, unknown> = { ...settingsDefaults[section], ...raw };
    for (const field of secretsOf(section)) {
      const v = raw[field];
      merged[field] = isEncrypted(v)
        ? await decryptSecret(v, env.SETTINGS_ENC_KEY).catch(() => {
            // SETTINGS_ENC_KEY changed: the old key cannot be read; treat as unset so it can be re-entered.
            console.warn(`cannot decrypt settings.${section}.${field}`);
            return "";
          })
        : envSecretFallback(env, section, field);
    }
    // Old data with missing/invalid fields: fall back to defaults instead of breaking the request.
    const parsed = settingsSchemas[section].safeParse(merged);
    return (parsed.success ? parsed.data : settingsDefaults[section]) as SettingsValues[K];
  }

  /** All settings for the Settings screen, with secrets masked. */
  async function getPublic(): Promise<PublicSettings> {
    const out: Record<string, unknown> = {};
    for (const section of Object.keys(settingsSchemas) as SettingsSection[]) {
      const values = (await get(section)) as Record<string, unknown>;
      const raw = await repos.settings.read(section);
      const pub: Record<string, unknown> = { ...values };
      for (const field of secretsOf(section)) {
        pub[field] = mask(values[field] as string, isEncrypted(raw[field]) ? "db" : "env");
      }
      out[section] = pub;
    }
    return out as PublicSettings;
  }

  /**
   * Saves one group. `update` has been validated by settingsUpdateSchema:
   * undefined secret field = keep, null/"" = delete, string = set new.
   */
  async function save(section: SettingsSection, update: Record<string, unknown>, userId: string): Promise<void> {
    const raw = await repos.settings.read(section);
    const secrets = secretsOf(section);
    const next: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(update)) {
      if (!secrets.includes(field)) next[field] = value;
    }
    for (const field of secrets) {
      const value = update[field];
      if (value === undefined) {
        if (raw[field] !== undefined) next[field] = raw[field];
      } else if (typeof value === "string" && value.trim() !== "") {
        next[field] = await encryptSecret(value.trim(), env.SETTINGS_ENC_KEY);
      }
      // null or "": do not write = delete
    }
    await repos.settings.upsert(section, next, secrets.length > 0, userId);
  }

  return {
    get,
    getPublic,

    /** Saves one group and returns the masked settings. */
    async update(section: SettingsSection, update: Record<string, unknown>, userId: string): Promise<PublicSettings> {
      await save(section, update, userId);
      // Roles follow the teacher list immediately (not only at the next sign-in).
      if (section === "accounts") await repos.users.syncRoles(teacherEmailList(await get("accounts"), env));
      return getPublic();
    },

    async testLlm(): Promise<SettingsTestResult> {
      const cfg = await get("llm");
      if (!cfg.apiKey) return { ok: false, message: "Chưa nhập API key." };
      try {
        const res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/models`, {
          headers: { Authorization: `Bearer ${cfg.apiKey}` },
        });
        if (!res.ok) {
          const msg = res.status === 401 ? "API key không hợp lệ." : `Lỗi ${res.status}: ${(await res.text()).slice(0, 200)}`;
          return { ok: false, message: msg };
        }
        const body = (await res.json()) as { data?: { id: string }[] };
        const models = (body.data ?? []).map((m) => m.id).sort();
        return { ok: true, message: `Kết nối thành công, ${models.length} model.`, models };
      } catch (err) {
        return { ok: false, message: `Không kết nối được: ${String(err)}` };
      }
    },

    /** Runs a hello-world program in each language. */
    async testSandbox(): Promise<SettingsTestResult> {
      const cfg = await get("sandbox");
      try {
        const runner = createSandboxRunner(cfg);
        const limits = { timeLimitMs: cfg.defaultTimeLimitMs, memoryLimitMb: cfg.defaultMemoryLimitMb };
        const lines: string[] = [];
        let ok = true;
        for (const lang of ["python", "cpp"] as const) {
          const t = HELLO[lang];
          const r = await runner.runOnce(lang, t.source, t.stdin, limits);
          const pass = r.verdict === "OK" && r.stdout.trim() === t.expected;
          ok &&= pass;
          lines.push(`${lang === "cpp" ? "C++" : "Python"}: ${pass ? "OK" : `${r.verdict} ${r.stderr.slice(0, 120)}`} (${r.timeMs ?? "?"} ms)`);
        }
        return { ok, message: lines.join(" · ") };
      } catch (err) {
        const msg = err instanceof SandboxError ? err.message : String(err);
        return { ok: false, message: msg };
      }
    },

    async testSimilarity(): Promise<SettingsTestResult> {
      const cfg = await get("similarity");
      if (cfg.useMock) return { ok: true, message: "Đang dùng Mock 1.1 (không gọi ra ngoài)." };
      if (!cfg.baseUrl) return { ok: false, message: "Chưa nhập Base URL của Nhóm 1.1." };
      try {
        // API 1.1 has no health endpoint: ask for a nonexistent scan; 404 = server is up and the key was accepted.
        const res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/api/v1/similarity/scans/__ping__`, {
          headers: { "X-API-Key": cfg.apiKey },
        });
        if (res.status === 401 || res.status === 403) {
          return { ok: false, message: `X-API-Key bị từ chối (${res.status}).` };
        }
        if (res.status >= 500) return { ok: false, message: `Server 1.1 lỗi ${res.status}.` };
        return { ok: true, message: `Kết nối được Nhóm 1.1 (HTTP ${res.status}).` };
      } catch (err) {
        return { ok: false, message: `Không kết nối được: ${String(err)}` };
      }
    },
  };
}
