import type { PgDatabase } from "drizzle-orm/pg-core";
import type { PostgresJsQueryResultHKT } from "drizzle-orm/postgres-js";
import type * as schema from "../db/schema";

/** A database handle or an open transaction: every repository works on either. */
export type Executor = PgDatabase<PostgresJsQueryResultHKT, typeof schema>;

/** Postgres unique_violation (also when wrapped by drizzle). */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}
