import { eq } from "drizzle-orm";
import { settings } from "../db/schema";
import type { Executor } from "./db";

/** settings (one row per section, JSON value; secrets are stored encrypted). */
export function settingsRepository(db: Executor) {
  return {
    async read(section: string): Promise<Record<string, unknown>> {
      const row = await db.query.settings.findFirst({ where: eq(settings.key, section) });
      return (row?.value as Record<string, unknown> | undefined) ?? {};
    },

    async upsert(section: string, value: Record<string, unknown>, isSecret: boolean, userId: string) {
      await db
        .insert(settings)
        .values({ key: section, value, isSecret, updatedBy: userId })
        .onConflictDoUpdate({
          target: settings.key,
          set: { value, isSecret, updatedBy: userId, updatedAt: new Date() },
        });
    },
  };
}
