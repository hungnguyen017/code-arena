import { Hono } from "hono";
import type { AppEnv } from "../types";

// TODO(agent A): CRUD bài tập — xem packages/shared/src/assignments.ts
export const assignmentRoutes = new Hono<AppEnv>();
