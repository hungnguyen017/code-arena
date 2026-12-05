import { z } from "zod";

/**
 * System configuration, stored per group (each group = 1 row in the `settings` table).
 * Secret fields (API keys) are encrypted at rest and never returned in plain text.
 */

export const riskLevelSchema = z.enum(["low", "medium", "high"]);

export const llmSettingsSchema = z.object({
  baseUrl: z.url(),
  apiKey: z.string(),
  gradingModel: z.string(),
  experimentModel: z.string(),
  temperature: z.number().min(0).max(2),
  maxSelfCheckRetries: z.int().min(0).max(5),
  defaultPromptVersion: z.enum(["v1", "v2", "v3"]),
});

export const plagiarismSettingsSchema = z.object({
  riskLevels: z.array(riskLevelSchema),
  /** Flag when max_similarity ≥ this value (%). null = unused. */
  minSimilarity: z.number().min(0).max(100).nullable(),
  vivaQuestionCount: z.int().min(2).max(3),
});

export const similaritySettingsSchema = z.object({
  useMock: z.boolean(),
  baseUrl: z.string(),
  apiKey: z.string(),
  pollIntervalSec: z.int().min(3).max(5),
  timeoutMin: z.int().min(1).max(60),
});

export const sandboxProviderSchema = z.enum(["onlinecompiler", "judge0"]);

export const sandboxSettingsSchema = z.object({
  provider: sandboxProviderSchema,
  baseUrl: z.string(),
  apiKey: z.string(),
  defaultTimeLimitMs: z.int().min(100).max(30_000),
  defaultMemoryLimitMb: z.int().min(16).max(512),
});

export const accountSettingsSchema = z.object({
  teacherEmails: z.array(z.email()),
});

export const settingsSchemas = {
  llm: llmSettingsSchema,
  plagiarism: plagiarismSettingsSchema,
  similarity: similaritySettingsSchema,
  sandbox: sandboxSettingsSchema,
  accounts: accountSettingsSchema,
} as const;

export type SettingsSection = keyof typeof settingsSchemas;
export const settingsSections = Object.keys(settingsSchemas) as SettingsSection[];
export type SettingsValues = { [K in SettingsSection]: z.infer<(typeof settingsSchemas)[K]> };

/** Secret fields of each group. */
export const secretFields = {
  llm: ["apiKey"],
  plagiarism: [],
  similarity: ["apiKey"],
  sandbox: ["apiKey"],
  accounts: [],
} as const satisfies { [K in SettingsSection]: readonly (keyof SettingsValues[K])[] };

export const settingsDefaults: SettingsValues = {
  llm: {
    baseUrl: "https://api.openai.com/v1",
    apiKey: "",
    gradingModel: "",
    experimentModel: "",
    temperature: 0,
    maxSelfCheckRetries: 3,
    defaultPromptVersion: "v3",
  },
  plagiarism: { riskLevels: ["high"], minSimilarity: 80, vivaQuestionCount: 3 },
  similarity: { useMock: true, baseUrl: "", apiKey: "", pollIntervalSec: 4, timeoutMin: 10 },
  sandbox: {
    provider: "onlinecompiler",
    baseUrl: "https://api.onlinecompiler.io",
    apiKey: "",
    defaultTimeLimitMs: 2000,
    defaultMemoryLimitMb: 256,
  },
  accounts: { teacherEmails: [] },
};

/** Secret field as returned to the client: only whether it is set and the last few characters. */
/** source: "db" = stored in Settings, "env" = taken from an environment variable (not yet stored in Settings). */
export const maskedSecretSchema = z.object({
  set: z.boolean(),
  hint: z.string().nullable(),
  source: z.enum(["db", "env"]).nullable(),
});
export type MaskedSecret = z.infer<typeof maskedSecretSchema>;

/** Shape the client receives: like SettingsValues but secret fields are replaced by MaskedSecret. */
export const publicSettingsSchema = z
  .object({
    llm: llmSettingsSchema.extend({ apiKey: maskedSecretSchema }),
    plagiarism: plagiarismSettingsSchema,
    similarity: similaritySettingsSchema.extend({ apiKey: maskedSecretSchema }),
    sandbox: sandboxSettingsSchema.extend({ apiKey: maskedSecretSchema }),
    accounts: accountSettingsSchema,
  })
  .meta({ id: "PublicSettings" });
export type PublicSettings = z.infer<typeof publicSettingsSchema>;

/** Compile-time check: publicSettingsSchema matches secretFields exactly. */
type MappedPublicSettings = {
  [K in SettingsSection]: Omit<SettingsValues[K], (typeof secretFields)[K][number]> & {
    [F in (typeof secretFields)[K][number]]: MaskedSecret;
  };
};
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
type _PublicSettingsMatchesSecretFields = Assert<Same<PublicSettings, MappedPublicSettings>>;

/**
 * Body when saving a group: regular fields are new values; secret fields:
 * omitted = keep, string = set new, null = delete.
 */
export function settingsUpdateSchema<K extends SettingsSection>(section: K) {
  const base = settingsSchemas[section] as z.ZodObject;
  const shape: Record<string, z.ZodType> = {};
  for (const [field, schema] of Object.entries(base.shape)) {
    shape[field] = (secretFields[section] as readonly string[]).includes(field)
      ? z.string().nullable().optional()
      : (schema as z.ZodType);
  }
  return z.object(shape);
}

export const settingsTestResultSchema = z
  .object({
    ok: z.boolean(),
    message: z.string(),
    /** LLM test: list of models fetched from GET /models. */
    models: z.array(z.string()).optional(),
  })
  .meta({ id: "SettingsTestResult" });
export type SettingsTestResult = z.infer<typeof settingsTestResultSchema>;
