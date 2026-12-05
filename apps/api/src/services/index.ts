import { createRepositories, type Executor } from "../repositories";
import { createAssignmentService } from "./assignments";
import { createAuthService } from "./auth";
import { createGradingService } from "./grading";
import { createSettingsService } from "./settings";
import { createSimilarityService } from "./similarity";
import { createSubmissionService } from "./submissions";

/** Wires repositories and services for one database handle (per request, or per workflow step). */
export function createServices(db: Executor, env: Env) {
  const repos = createRepositories(db);
  const settings = createSettingsService(repos, env);
  const grading = createGradingService(repos, settings, env);
  return {
    settings,
    grading,
    auth: createAuthService(repos, settings, env),
    assignments: createAssignmentService(repos),
    submissions: createSubmissionService(repos, settings, grading, env),
    similarity: createSimilarityService(repos),
  };
}

export type Services = ReturnType<typeof createServices>;
