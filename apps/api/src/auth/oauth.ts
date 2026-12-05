import { Google, decodeIdToken, generateCodeVerifier, generateState } from "arctic";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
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

authRoutes.get("/me", returns(meSchema, { summary: "Current user" }), (c) => {
  const u = c.var.user;
  if (!u) return c.json({ error: "unauthenticated" }, 401);
  return c.json({ id: u.id, name: u.name, email: u.email, avatarUrl: u.avatarUrl, role: u.role });
});

authRoutes.post("/logout", returns(okSchema, { summary: "Log out" }), async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

authRoutes.get("/google", redirects({ summary: "Google sign-in (redirects to Google)" }), (c) => {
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
  // Google redirects back with ?error=access_denied when the user cancels the consent screen.
  const providerError = c.req.query("error");
  if (providerError) return fail(providerError === "access_denied" ? "access_denied" : "oauth_failed");
  if (!code || !state || !verifier || state !== storedState) return fail("invalid_state");

  let profile: Profile;
  try {
    const tokens = await google(c.env).validateAuthorizationCode(code, verifier);
    profile = googleProfileFromIdToken(tokens.idToken());
  } catch (err) {
    console.error("oauth callback failed", err);
    return fail(err instanceof Error && err.message === "no_verified_email" ? "no_verified_email" : "oauth_failed");
  }

  const userId = await c.var.services.auth.signIn({ provider: PROVIDER, ...profile });
  await createSession(c, userId);
  return c.redirect("/");
});
