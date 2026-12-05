import type { StandardSchemaV1 } from "@standard-schema/spec";
import { describeRoute, resolver, validator } from "hono-openapi";
import { z } from "zod";

/** Validate JSON body; schema cũng được đưa vào /api/openapi.json. */
export const jsonBody = <S extends StandardSchemaV1>(schema: S) =>
  validator("json", schema, (result, c) => {
    if (!result.success) return c.json({ error: "validation_error", issues: result.error }, 400);
  });

type DocOptions = { summary?: string; status?: number; description?: string };

/**
 * Chỉ để tài liệu OpenAPI: khai báo response JSON thành công của route (không validate lúc chạy).
 * Đặt trước handler, vd `app.get("/x", returns(xSchema, { summary: "..." }), handler)`.
 */
export const returns = <S extends StandardSchemaV1>(schema: S, { summary, status = 200, description = "OK" }: DocOptions = {}) =>
  describeRoute({
    ...(summary ? { summary } : {}),
    responses: { [status]: { description, content: { "application/json": { schema: resolver(schema) } } } },
  });

/** Như `returns` nhưng cho response không phải JSON (text/csv, text/html, ...). */
export const returnsRaw = (contentType: string, { summary, status = 200, description = "OK" }: DocOptions = {}) =>
  describeRoute({
    ...(summary ? { summary } : {}),
    responses: { [status]: { description, content: { [contentType]: { schema: { type: "string" } } } } },
  });

/** Route trả về chuyển hướng (302), vd OAuth. */
export const redirects = ({ summary, description = "Chuyển hướng" }: Omit<DocOptions, "status"> = {}) =>
  describeRoute({ ...(summary ? { summary } : {}), responses: { 302: { description } } });

/** Response nhỏ dùng chung (chỉ cho tài liệu). */
export const okSchema = z.object({ ok: z.literal(true) });
export const instanceIdSchema = z.object({ instanceId: z.string() });
