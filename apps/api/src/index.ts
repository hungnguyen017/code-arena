import { Hono } from "hono";
import { authRoutes } from "./auth/oauth";
import { loadUser } from "./auth/session";
import { createDb } from "./db/client";
import { HTTPException } from "hono/http-exception";
import { buildOpenApi, DOCS_HTML } from "./docs/openapi";
import { startDueGradings } from "./grading/start";
import { assignmentRoutes } from "./routes/assignments";
import { experimentRoutes } from "./routes/experiments";
import { gradingRoutes } from "./routes/grading";
import { mock11Routes } from "./routes/mock11";
import { settingsRoutes } from "./routes/settings";
import { submissionRoutes } from "./routes/submissions";
import { okSchema, returns } from "./lib/validate";
import type { AppEnv } from "./types";

const app = new Hono<AppEnv>().basePath("/api");

app.get("/health", returns(okSchema, { summary: "Liveness check" }), (c) => c.json({ ok: true }));

app.use("*", async (c, next) => {
  const { db, client } = createDb(c.env.HYPERDRIVE.connectionString);
  c.set("db", db);
  try {
    await next();
  } finally {
    c.executionCtx.waitUntil(client.end());
  }
});
app.use("*", loadUser);

app.get("/docs", (c) => c.html(DOCS_HTML));
app.get("/openapi.json", async (c) => c.json(await buildOpenApi(app)));

app.route("/auth", authRoutes);
app.route("/settings", settingsRoutes);
// submissionRoutes defines full paths (/assignments/:id/submissions, /submissions/:id, ...).
app.route("/", submissionRoutes);
app.route("/", gradingRoutes);
app.route("/experiments", experimentRoutes);
app.route("/mock/1.1", mock11Routes);
app.route("/assignments", assignmentRoutes);

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: "validation_error", issues: [{ path: [], message: err.message }] }, err.status);
  console.error(err);
  return c.json({ error: "internal_error" }, 500);
});

/** Cron (every 5 minutes): auto-grade assignments past their due date. */
const scheduled: ExportedHandlerScheduledHandler<Env> = async (_controller, env, ctx) => {
  const { db, client } = createDb(env.HYPERDRIVE.connectionString);
  try {
    const started = await startDueGradings(db, env);
    if (started.length) console.log("auto grading started", started);
  } finally {
    ctx.waitUntil(client.end());
  }
};

export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>;
export { JudgeSubmissionWorkflow } from "./workflows/judge";
export { GradeAssignmentWorkflow } from "./workflows/grade";
export { ExperimentWorkflow } from "./workflows/experiment";
