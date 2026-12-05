import { Hono } from "hono";
import { authRoutes } from "./auth/oauth";
import { loadUser } from "./auth/session";
import { createDb } from "./db/client";
import { assignmentRoutes } from "./routes/assignments";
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

app.route("/auth", authRoutes);
app.route("/settings", settingsRoutes);
// submissionRoutes định nghĩa đường dẫn đầy đủ (/assignments/:id/submissions, /submissions/:id, ...).
app.route("/", submissionRoutes);
app.route("/assignments", assignmentRoutes);

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "internal_error" }, 500);
});

export default app;
export { JudgeSubmissionWorkflow } from "./workflows/judge";
