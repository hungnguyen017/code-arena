import {
  runInputSchema,
  runResultSchema,
  submissionDetailSchema,
  submissionListItemSchema,
  submitInputSchema,
} from "@code-arena/shared";
import { Hono } from "hono";
import { z } from "zod";
import { requireUser } from "../auth/session";
import { currentUser, jsonBody, returns, uuidParam } from "../lib/validate";
import type { AppEnv } from "../types";

/** Mounted at /api/assignments/:id (submissions of one assignment). */
export const assignmentSubmissionRoutes = new Hono<AppEnv>();

assignmentSubmissionRoutes.use("/submissions", requireUser);
assignmentSubmissionRoutes.use("/run", requireUser);

/** Submit: saves the submission, then starts the judge workflow. */
assignmentSubmissionRoutes.post(
  "/submissions",
  returns(z.object({ id: z.string() }), { status: 201, summary: "Submit" }),
  jsonBody(submitInputSchema),
  async (c) => {
    const id = uuidParam(c, "id");
    return c.json(await c.var.services.submissions.submit(id, currentUser(c), c.req.valid("json")), 201);
  },
);

/** Dry run with sample tests; saves nothing. */
assignmentSubmissionRoutes.post(
  "/run",
  returns(runResultSchema, { summary: "Dry run with sample tests" }),
  jsonBody(runInputSchema),
  async (c) => c.json(await c.var.services.submissions.dryRun(uuidParam(c, "id"), c.req.valid("json"))),
);

/** Teachers see all submissions, students only their own. Newest first. */
assignmentSubmissionRoutes.get("/submissions", returns(z.array(submissionListItemSchema), { summary: "List submissions" }), async (c) =>
  c.json(await c.var.services.submissions.list(uuidParam(c, "id"), currentUser(c))),
);

/** Mounted at /api/submissions. */
export const submissionRoutes = new Hono<AppEnv>();

submissionRoutes.use("*", requireUser);

/** Submission detail: owner or teacher. */
submissionRoutes.get("/:id", returns(submissionDetailSchema, { summary: "Submission detail" }), async (c) =>
  c.json(await c.var.services.submissions.get(uuidParam(c, "id"), currentUser(c))),
);
