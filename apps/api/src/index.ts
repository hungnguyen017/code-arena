import { Hono } from "hono";
import { authRoutes } from "./auth/oauth";
import { loadUser } from "./auth/session";
import { createDb } from "./db/client";
import { buildOpenApi, DOCS_HTML } from "./docs/openapi";
import { startDueGradings } from "./grading/start";
import { assignmentRoutes } from "./routes/assignments";
import { experimentRoutes } from "./routes/experiments";
import { gradingRoutes } from "./routes/grading";
import { mock11Routes } from "./routes/mock11";
import { settingsRoutes } from "./routes/settings";
import { submissionRoutes } from "./routes/submissions";
import type { AppEnv } from "./types";

const app = new Hono<AppEnv>().basePath("/api");

app.get("/health", (c) => c.json({ ok: true }));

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

// Tài liệu API (Swagger UI) — chỉ giảng viên.
app.get("/docs", (c) => (c.var.user?.role === "teacher" ? c.html(DOCS_HTML) : c.redirect("/login")));
app.get("/openapi.json", (c) => {
  if (!c.var.user) return c.json({ error: "unauthenticated" }, 401);
  if (c.var.user.role !== "teacher") return c.json({ error: "forbidden" }, 403);
  return c.json(buildOpenApi(new URL(c.req.url).origin));
});

app.route("/auth", authRoutes);
app.route("/settings", settingsRoutes);
// submissionRoutes định nghĩa đường dẫn đầy đủ (/assignments/:id/submissions, /submissions/:id, ...).
app.route("/", submissionRoutes);
app.route("/", gradingRoutes);
app.route("/experiments", experimentRoutes);
app.route("/mock/1.1", mock11Routes);
app.route("/assignments", assignmentRoutes);

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal_error" }, 500);
});

/** Cron (mỗi 5 phút): tự chấm các bài tập đã quá hạn nộp. */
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
