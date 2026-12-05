import {
  secretFields,
  settingsDefaults,
  settingsSchemas,
  type MaskedSecret,
  type PublicSettings,
  type SettingsSection,
  type SettingsValues,
} from "@code-arena/shared";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { settings } from "../db/schema";
import { decryptSecret, encryptSecret, isEncrypted } from "./secrets";

/**
 * Secrets come from environment variables when the DB has none (handy for dev / bootstrap).
 * Values in Settings always take precedence.
 */
function envSecretFallback(env: Env, section: SettingsSection, field: string): string {
  if (section === "sandbox" && field === "apiKey") return env.ONLINECOMPILER_API_KEY ?? "";
  return "";
}

const isSecret = (section: SettingsSection, field: string) =>
  (secretFields[section] as readonly string[]).includes(field);

async function readRaw(db: Db, section: SettingsSection): Promise<Record<string, unknown>> {
  const row = await db.query.settings.findFirst({ where: eq(settings.key, section) });
  return (row?.value as Record<string, unknown> | undefined) ?? {};
}

/** Reads one settings group, with secrets decrypted and merged with defaults. */
export async function getSettings<K extends SettingsSection>(
  db: Db,
  env: Env,
  section: K,
): Promise<SettingsValues[K]> {
  const raw = await readRaw(db, section);
  const merged: Record<string, unknown> = { ...settingsDefaults[section], ...raw };
  for (const field of secretFields[section] as readonly string[]) {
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

function mask(secret: string, source: "db" | "env"): MaskedSecret {
  if (!secret) return { set: false, hint: null, source: null };
  return { set: true, hint: secret.length > 8 ? `…${secret.slice(-4)}` : "…", source };
}

/** All settings for the Settings screen, with secrets masked. */
export async function getPublicSettings(db: Db, env: Env): Promise<PublicSettings> {
  const out: Record<string, unknown> = {};
  for (const section of Object.keys(settingsSchemas) as SettingsSection[]) {
    const values = (await getSettings(db, env, section)) as Record<string, unknown>;
    const raw = await readRaw(db, section);
    const pub: Record<string, unknown> = { ...values };
    for (const field of secretFields[section] as readonly string[]) {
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
export async function saveSettings(
  db: Db,
  env: Env,
  section: SettingsSection,
  update: Record<string, unknown>,
  userId: string,
): Promise<void> {
  const raw = await readRaw(db, section);
  const next: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(update)) {
    if (!isSecret(section, field)) next[field] = value;
  }
  for (const field of secretFields[section] as readonly string[]) {
    const value = update[field];
    if (value === undefined) {
      if (raw[field] !== undefined) next[field] = raw[field];
    } else if (typeof value === "string" && value.trim() !== "") {
      next[field] = await encryptSecret(value.trim(), env.SETTINGS_ENC_KEY);
    }
    // null or "": do not write = delete
  }
  const hasSecret = (secretFields[section] as readonly string[]).length > 0;
  await db
    .insert(settings)
    .values({ key: section, value: next, isSecret: hasSecret, updatedBy: userId })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: next, isSecret: hasSecret, updatedBy: userId, updatedAt: new Date() },
    });
}
