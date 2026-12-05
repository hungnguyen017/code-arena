import { Hono } from "hono";
import { authRoutes } from "./auth/oauth";
import { loadUser } from "./auth/session";
import { createDb } from "./db/client";
import { buildOpenApi, DOCS_HTML } from "./docs/openapi";
import { errorHandler } from "./lib/errors";
import { okSchema, returns } from "./lib/validate";
import { assignmentRoutes } from "./routes/assignments";
import { assignmentGradingRoutes, gradeRoutes } from "./routes/grading";
import { mock11Routes } from "./routes/mock11";
import { settingsRoutes } from "./routes/settings";
import { assignmentSubmissionRoutes, submissionRoutes } from "./routes/submissions";
import { createServices } from "./services";
import type { AppEnv } from "./types";

const app = new Hono<AppEnv>().basePath("/api");

app.get("/health", returns(okSchema, { summary: "Liveness check" }), (c) => c.json({ ok: true }));

app.use("*", async (c, next) => {
  const { db, client } = createDb(c.env.HYPERDRIVE.connectionString);
  c.set("db", db);
  c.set("services", createServices(db, c.env));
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
// Assignment-scoped routers go before assignmentRoutes so their own auth middleware runs first.
app.route("/assignments/:id", assignmentSubmissionRoutes);
app.route("/assignments/:id", assignmentGradingRoutes);
app.route("/submissions", submissionRoutes);
app.route("/grades", gradeRoutes);
app.route("/mock/1.1", mock11Routes);
app.route("/assignments", assignmentRoutes);

app.onError(errorHandler);

/** Cron (every 5 minutes): auto-grade assignments past their due date. */
const scheduled: ExportedHandlerScheduledHandler<Env> = async (_controller, env, ctx) => {
  const { db, client } = createDb(env.HYPERDRIVE.connectionString);
  try {
    const services = createServices(db, env);
    const started = await services.grading.startDue();
    if (started.length) console.log("auto grading started", started);
    const purged = await services.auth.purgeExpiredSessions();
    if (purged) console.log("expired sessions removed", purged);
  } finally {
    ctx.waitUntil(client.end());
  }
};

export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>;
export { JudgeSubmissionWorkflow } from "./workflows/judge";
export { GradeAssignmentWorkflow } from "./workflows/grade";
