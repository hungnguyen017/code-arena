import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export function createDb(connectionString: string) {
  // Hyperdrive đã gộp kết nối phía Cloudflare; mỗi request chỉ cần vài kết nối.
  const client = postgres(connectionString, { max: 5, fetch_types: false });
  return { db: drizzle(client, { schema }), client };
}

export type Db = ReturnType<typeof createDb>["db"];
