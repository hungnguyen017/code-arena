import { assignmentDetailSchema, assignmentInputSchema, assignmentSummarySchema } from "@code-arena/shared";
import { Hono } from "hono";
import { z } from "zod";
import { requireTeacher, requireUser } from "../auth/session";
import { currentUser, jsonBody, okSchema, returns, uuidParam } from "../lib/validate";
import type { AppEnv } from "../types";

/** Mounted at /api/assignments. */
export const assignmentRoutes = new Hono<AppEnv>();

assignmentRoutes.use("*", requireUser);

assignmentRoutes.get("/", returns(z.array(assignmentSummarySchema), { summary: "List assignments" }), async (c) =>
  c.json(await c.var.services.assignments.list(currentUser(c))),
);

assignmentRoutes.post(
  "/",
  returns(assignmentDetailSchema, { status: 201, summary: "Create assignment (teacher)" }),
  requireTeacher,
  jsonBody(assignmentInputSchema),
  async (c) => c.json(await c.var.services.assignments.create(c.req.valid("json"), currentUser(c).id), 201),
);

assignmentRoutes.get("/:id", returns(assignmentDetailSchema, { summary: "Assignment detail" }), async (c) =>
  c.json(await c.var.services.assignments.get(uuidParam(c, "id"), currentUser(c))),
);

assignmentRoutes.put(
  "/:id",
  returns(assignmentDetailSchema, { summary: "Update assignment (teacher)" }),
  requireTeacher,
  jsonBody(assignmentInputSchema),
  async (c) => c.json(await c.var.services.assignments.update(uuidParam(c, "id"), c.req.valid("json"))),
);

assignmentRoutes.delete("/:id", returns(okSchema, { summary: "Delete assignment (teacher)" }), requireTeacher, async (c) => {
  await c.var.services.assignments.delete(uuidParam(c, "id"));
  return c.json({ ok: true });
});
