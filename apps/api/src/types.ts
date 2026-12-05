import type { Db } from "./db/client";
import type { users } from "./db/schema";

export type User = typeof users.$inferSelect;

export type AppEnv = {
  Bindings: Env;
  Variables: {
    db: Db;
    user: User | null;
  };
};
