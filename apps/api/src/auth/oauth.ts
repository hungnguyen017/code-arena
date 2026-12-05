import { Google, decodeIdToken, generateCodeVerifier, generateState } from "arctic";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { oauthAccounts, users } from "../db/schema";
import { getSettings } from "../lib/settings";
import { meSchema } from "@code-arena/shared";
import { okSchema, redirects, returns } from "../lib/validate";
import type { AppEnv } from "../types";
import { createSession, destroySession } from "./session";

type Profile = { providerUserId: string; email: string; name: string; avatarUrl: string | null };

const STATE_COOKIE = "ca_oauth_state";
const VERIFIER_COOKIE = "ca_oauth_verifier";

const PROVIDER = "google" as const;

function google(env: Env) {
  return new Google(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, `${env.APP_URL}/api/auth/google/callback`);
}

function googleProfileFromIdToken(idToken: string): Profile {
  const claims = decodeIdToken(idToken) as {
    sub: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  if (!claims.email || !claims.email_verified) throw new Error("no_verified_email");
  return {
    providerUserId: claims.sub,
    email: claims.email.toLowerCase(),
    name: claims.name ?? claims.email,
    avatarUrl: claims.picture ?? null,
  };
}

export const authRoutes = new Hono<AppEnv>();

authRoutes.get("/me", returns(meSchema, { summary: "Người dùng hiện tại" }), (c) => {
  const u = c.var.user;
  if (!u) return c.json({ error: "unauthenticated" }, 401);
  return c.json({ id: u.id, name: u.name, email: u.email, avatarUrl: u.avatarUrl, role: u.role });
});

authRoutes.post("/logout", returns(okSchema, { summary: "Đăng xuất" }), async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

authRoutes.get("/google", redirects({ summary: "Đăng nhập Google (chuyển tới Google)" }), (c) => {
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) return c.redirect("/login?error=oauth_not_configured");
  const state = generateState();
  const cookieOpts = {
    httpOnly: true,
    secure: c.env.APP_URL.startsWith("https://"),
    sameSite: "Lax" as const,
    path: "/",
    maxAge: 600,
  };
  setCookie(c, STATE_COOKIE, state, cookieOpts);

  const verifier = generateCodeVerifier();
  setCookie(c, VERIFIER_COOKIE, verifier, cookieOpts);
  const url = google(c.env).createAuthorizationURL(state, verifier, ["openid", "profile", "email"]);
  return c.redirect(url.toString());
});

authRoutes.get("/google/callback", redirects({ summary: "Google OAuth callback" }), async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const storedState = getCookie(c, STATE_COOKIE);
  const verifier = getCookie(c, VERIFIER_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: "/" });
  deleteCookie(c, VERIFIER_COOKIE, { path: "/" });

  const fail = (reason: string) => c.redirect(`/login?error=${encodeURIComponent(reason)}`);
  if (!code || !state || !verifier || state !== storedState) return fail("invalid_state");

  let profile: Profile;
  try {
    const tokens = await google(c.env).validateAuthorizationCode(code, verifier);
    profile = googleProfileFromIdToken(tokens.idToken());
  } catch (err) {
    console.error("oauth callback failed", err);
    return fail(err instanceof Error && err.message === "no_verified_email" ? "no_verified_email" : "oauth_failed");
  }

  const db = c.var.db;
  const { teacherEmails } = await getSettings(db, c.env, "accounts");
  const bootstrap = c.env.BOOTSTRAP_TEACHER_EMAIL?.toLowerCase();
  const isTeacher = teacherEmails.some((e) => e.toLowerCase() === profile.email) || (!!bootstrap && bootstrap === profile.email);

  const userId = await db.transaction(async (tx) => {
    const linked = await tx
      .select({ userId: oauthAccounts.userId })
      .from(oauthAccounts)
      .where(and(eq(oauthAccounts.provider, PROVIDER), eq(oauthAccounts.providerUserId, profile.providerUserId)))
      .limit(1);

    let id = linked[0]?.userId;
    if (!id) {
      // Ghép theo email Google đã xác minh: cùng email → cùng tài khoản.
      const existing = await tx.select({ id: users.id }).from(users).where(eq(users.email, profile.email)).limit(1);
      id =
        existing[0]?.id ??
        (
          await tx
            .insert(users)
            .values({
              email: profile.email,
              name: profile.name,
              avatarUrl: profile.avatarUrl,
              role: isTeacher ? "teacher" : "student",
            })
            .returning({ id: users.id })
        )[0]!.id;
      await tx.insert(oauthAccounts).values({ provider: PROVIDER, providerUserId: profile.providerUserId, userId: id });
    }
    // Email được thêm vào danh sách giảng viên sau khi đã đăng ký → nâng quyền ở lần đăng nhập kế tiếp.
    if (isTeacher) await tx.update(users).set({ role: "teacher" }).where(eq(users.id, id));
    return id;
  });

  await createSession(c, userId);
  return c.redirect("/");
});
