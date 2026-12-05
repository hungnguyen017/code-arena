import type { ErrorHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * Expected business error, thrown by services and rendered by `app.onError` as
 * `{ error: code, ...extra }` with the given HTTP status.
 */
export class AppError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = "AppError";
  }
}

export const notFound = () => new AppError(404, "not_found");
export const badRequest = (code: string, extra?: Record<string, unknown>) => new AppError(400, code, extra);
export const forbidden = (code: string, extra?: Record<string, unknown>) => new AppError(403, code, extra);
export const conflict = (code: string, extra?: Record<string, unknown>) => new AppError(409, code, extra);

/** 400 with the same body shape as `jsonBody` validation failures. */
export const validationError = (issues: unknown) => badRequest("validation_error", { issues });

/** app.onError: AppError -> its JSON body; anything unexpected -> 500 internal_error. */
export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof AppError) return c.json({ error: err.code, ...err.extra }, err.status);
  if (err instanceof HTTPException) {
    // 400s thrown by Hono's validator (malformed JSON body in jsonBody) keep the validation_error shape.
    if (err.status === 400) return c.json({ error: "validation_error", issues: [{ path: [], message: err.message }] }, 400);
    return err.getResponse();
  }
  console.error(err);
  return c.json({ error: "internal_error" }, 500);
};
