import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export function createDb(connectionString: string) {
  // Hyperdrive already pools connections on the Cloudflare side; each request only needs a few connections.
  const client = postgres(connectionString, { max: 5, fetch_types: false });
  return { db: drizzle(client, { schema }), client };
}

export type Db = ReturnType<typeof createDb>["db"];
