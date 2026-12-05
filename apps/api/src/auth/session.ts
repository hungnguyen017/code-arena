import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv } from "../types";

export const SESSION_COOKIE = "ca_session";

const isSecure = (c: Context<AppEnv>) => c.env.APP_URL.startsWith("https://");

function setSessionCookie(c: Context<AppEnv>, token: string, expiresAt: Date) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecure(c),
    sameSite: "Lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function createSession(c: Context<AppEnv>, userId: string) {
  const { token, expiresAt } = await c.var.services.auth.createSession(userId);
  setSessionCookie(c, token, expiresAt);
}

export async function destroySession(c: Context<AppEnv>) {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.var.services.auth.destroySession(token);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

/** Attaches c.var.user (or null) to every request. */
export const loadUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  const session = token ? await c.var.services.auth.userForSession(token) : null;
  c.set("user", session?.user ?? null);
  if (token && session?.renewedUntil) setSessionCookie(c, token, session.renewedUntil);
  await next();
};

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.user) return c.json({ error: "unauthenticated" }, 401);
  await next();
};

export const requireTeacher: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.user) return c.json({ error: "unauthenticated" }, 401);
  if (c.var.user.role !== "teacher") return c.json({ error: "forbidden" }, 403);
  await next();
};
