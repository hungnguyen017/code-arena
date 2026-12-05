import type { Db } from "./db/client";
import type { UserRow } from "./repositories";
import type { Services } from "./services";

export type User = UserRow;

export type AppEnv = {
  Bindings: Env;
  Variables: {
    db: Db;
    services: Services;
    user: User | null;
  };
};
