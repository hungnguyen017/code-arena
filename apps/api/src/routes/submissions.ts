import { Hono } from "hono";
import type { AppEnv } from "../types";

// TODO(agent B): nộp bài, chạy thử, xem bài nộp — xem packages/shared/src/assignments.ts
export const submissionRoutes = new Hono<AppEnv>();
