import type { StandardSchemaV1 } from "@standard-schema/spec";
import { describeRoute, resolver, validator } from "hono-openapi";
import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv, User } from "../types";
import { notFound } from "./errors";
import { isUuid } from "./uuid";

/** Validates the JSON body; the schema is also included in /api/openapi.json. */
export const jsonBody = <S extends StandardSchemaV1>(schema: S) =>
  validator("json", schema, (result, c) => {
    if (!result.success) return c.json({ error: "validation_error", issues: result.error }, 400);
  });

type DocOptions = { summary?: string; status?: number; description?: string };

/**
 * OpenAPI documentation only: declares the route's successful JSON response (not validated at runtime).
 * Place before the handler, e.g. `app.get("/x", returns(xSchema, { summary: "..." }), handler)`.
 */
export const returns = <S extends StandardSchemaV1>(schema: S, { summary, status = 200, description = "OK" }: DocOptions = {}) =>
  describeRoute({
    ...(summary ? { summary } : {}),
    responses: { [status]: { description, content: { "application/json": { schema: resolver(schema) } } } },
  });

/** Like `returns` but for non-JSON responses (text/csv, text/html, ...). */
export const returnsRaw = (contentType: string, { summary, status = 200, description = "OK" }: DocOptions = {}) =>
  describeRoute({
    ...(summary ? { summary } : {}),
    responses: { [status]: { description, content: { [contentType]: { schema: { type: "string" } } } } },
  });

/** Route that returns a redirect (302), e.g. OAuth. */
export const redirects = ({ summary, description = "Redirect" }: Omit<DocOptions, "status"> = {}) =>
  describeRoute({ ...(summary ? { summary } : {}), responses: { 302: { description } } });

/** Small shared responses (documentation only). */
export const okSchema = z.object({ ok: z.literal(true) });
export const instanceIdSchema = z.object({ instanceId: z.string() });

/** Route param that must be a UUID; anything else is 404 `{ error: "not_found" }` (same as a missing row). */
export function uuidParam(c: Context, name: string): string {
  const value = c.req.param(name) ?? "";
  if (!isUuid(value)) throw notFound();
  return value;
}

/** The logged-in user; only call behind requireUser / requireTeacher. */
export const currentUser = (c: Context<AppEnv>): User => c.var.user!;
