import { publicSettingsSchema, settingsSections, settingsTestResultSchema, settingsUpdateSchema, type SettingsSection } from "@code-arena/shared";
import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { z } from "zod";
import { requireTeacher } from "../auth/session";
import { validationError } from "../lib/errors";
import { currentUser, returns } from "../lib/validate";
import type { AppEnv } from "../types";

const isSection = (s: string): s is SettingsSection => (settingsSections as string[]).includes(s);

/** Mounted at /api/settings (teacher only). */
export const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.use("*", requireTeacher);

settingsRoutes.get("/", returns(publicSettingsSchema, { summary: "View settings (secrets masked)" }), async (c) =>
  c.json(await c.var.services.settings.getPublic()),
);

settingsRoutes.put(
  "/:section",
  describeRoute({
    summary: "Save one settings group",
    requestBody: {
      content: { "application/json": { schema: resolver(z.union(settingsSections.map((k) => settingsUpdateSchema(k)))) } },
    },
    responses: { 200: { description: "OK", content: { "application/json": { schema: resolver(publicSettingsSchema) } } } },
  }),
  async (c) => {
    // Body schema depends on the section, so it is validated here rather than with jsonBody.
    const section = c.req.param("section");
    if (!isSection(section)) return c.notFound();
    const parsed = settingsUpdateSchema(section).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) throw validationError(parsed.error.issues);
    return c.json(await c.var.services.settings.update(section, parsed.data, currentUser(c).id));
  },
);

settingsRoutes.post("/test/llm", returns(settingsTestResultSchema, { summary: "Test LLM connection" }), async (c) =>
  c.json(await c.var.services.settings.testLlm()),
);

settingsRoutes.post("/test/sandbox", returns(settingsTestResultSchema, { summary: "Test sandbox connection" }), async (c) =>
  c.json(await c.var.services.settings.testSandbox()),
);

settingsRoutes.post("/test/similarity", returns(settingsTestResultSchema, { summary: "Test Group 1.1 connection" }), async (c) =>
  c.json(await c.var.services.settings.testSimilarity()),
);
