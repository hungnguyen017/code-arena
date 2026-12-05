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
 * Bí mật lấy từ biến môi trường khi DB chưa có (tiện cho dev / bootstrap).
 * Giá trị trong Settings luôn được ưu tiên.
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

/** Đọc một nhóm cấu hình, đã giải mã bí mật, đã ghép với giá trị mặc định. */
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
          // SETTINGS_ENC_KEY đã đổi → không đọc được key cũ; coi như chưa đặt để nhập lại.
          console.warn(`cannot decrypt settings.${section}.${field}`);
          return "";
        })
      : envSecretFallback(env, section, field);
  }
  // Dữ liệu cũ thiếu/sai trường → quay về mặc định thay vì làm hỏng request.
  const parsed = settingsSchemas[section].safeParse(merged);
  return (parsed.success ? parsed.data : settingsDefaults[section]) as SettingsValues[K];
}

function mask(secret: string, source: "db" | "env"): MaskedSecret {
  if (!secret) return { set: false, hint: null, source: null };
  return { set: true, hint: secret.length > 8 ? `…${secret.slice(-4)}` : "…", source };
}

/** Toàn bộ cấu hình cho màn hình Settings — bí mật đã che. */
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
 * Lưu một nhóm. `update` đã được validate bằng settingsUpdateSchema:
 * trường bí mật undefined = giữ nguyên, null/"" = xoá, chuỗi = đặt mới.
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
    // null hoặc "" → không ghi = xoá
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
