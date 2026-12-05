import { assignmentsRepository } from "./assignments";
import type { Executor } from "./db";
import { gradingRepository } from "./grading";
import { settingsRepository } from "./settings";
import { similarityRepository } from "./similarity";
import { submissionsRepository } from "./submissions";
import { usersRepository } from "./users";

export type RepositorySet = {
  users: ReturnType<typeof usersRepository>;
  assignments: ReturnType<typeof assignmentsRepository>;
  submissions: ReturnType<typeof submissionsRepository>;
  grading: ReturnType<typeof gradingRepository>;
  similarity: ReturnType<typeof similarityRepository>;
  settings: ReturnType<typeof settingsRepository>;
};

export type Repositories = RepositorySet & {
  /** Runs `fn` in one transaction with repositories bound to it. */
  transaction<T>(fn: (tx: Repositories) => Promise<T>): Promise<T>;
};

/** All repositories bound to one database handle (or transaction). */
export function createRepositories(db: Executor): Repositories {
  return {
    users: usersRepository(db),
    assignments: assignmentsRepository(db),
    submissions: submissionsRepository(db),
    grading: gradingRepository(db),
    similarity: similarityRepository(db),
    settings: settingsRepository(db),
    transaction: (fn) => db.transaction((tx) => fn(createRepositories(tx))),
  };
}

export { isUniqueViolation, type Executor } from "./db";
export type * from "./assignments";
export type * from "./submissions";
export type * from "./grading";
export type * from "./similarity";
export type { UserRow } from "./users";
