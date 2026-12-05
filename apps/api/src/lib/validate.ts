import type { StandardSchemaV1 } from "@standard-schema/spec";
import { validator } from "hono-openapi";

/** Validate JSON body; schema cũng được đưa vào /api/openapi.json. */
export const jsonBody = <S extends StandardSchemaV1>(schema: S) =>
  validator("json", schema, (result, c) => {
    if (!result.success) return c.json({ error: "validation_error", issues: result.error }, 400);
  });
