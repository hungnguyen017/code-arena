import { assignmentGradingStateSchema, gradebookRowSchema, gradeUpdateInputSchema, gradeViewSchema } from "@code-arena/shared";
import { Hono } from "hono";
import { z } from "zod";
import { requireTeacher } from "../auth/session";
import { instanceIdSchema, jsonBody, returns, uuidParam } from "../lib/validate";
import type { AppEnv } from "../types";

/** Mounted at /api/assignments/:id (grading of one assignment, teacher only). */
export const assignmentGradingRoutes = new Hono<AppEnv>();

assignmentGradingRoutes.use("/grade", requireTeacher);
assignmentGradingRoutes.use("/grading", requireTeacher);
assignmentGradingRoutes.use("/gradebook", requireTeacher);

/** Teacher triggers grading (Group 1.1 + AI). 409 if grading is already running. */
assignmentGradingRoutes.post("/grade", returns(instanceIdSchema, { status: 202, summary: "Start grading an assignment" }), async (c) =>
  c.json(await c.var.services.grading.start(uuidParam(c, "id")), 202),
);

assignmentGradingRoutes.get("/grading", returns(assignmentGradingStateSchema, { summary: "Grading progress" }), async (c) =>
  c.json(await c.var.services.grading.state(uuidParam(c, "id"))),
);

/** Latest submission of each student, similarity (latest scan run), score. Sorted by student name. */
assignmentGradingRoutes.get("/gradebook", returns(z.array(gradebookRowSchema), { summary: "Gradebook" }), async (c) =>
  c.json(await c.var.services.grading.gradebook(uuidParam(c, "id"))),
);

/** Mounted at /api/grades (teacher only). */
export const gradeRoutes = new Hono<AppEnv>();

gradeRoutes.use("*", requireTeacher);

/** Teacher approves or edits the score. */
gradeRoutes.patch(
  "/:submissionId",
  returns(gradeViewSchema, { summary: "Approve or edit grade" }),
  jsonBody(gradeUpdateInputSchema),
  async (c) => c.json(await c.var.services.grading.updateGrade(uuidParam(c, "submissionId"), c.req.valid("json"))),
);
