import { oauthProviderSchema, type OAuthProvider } from "@code-arena/shared";
import { GitHub, Google, decodeIdToken, generateCodeVerifier, generateState } from "arctic";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { oauthAccounts, users } from "../db/schema";
import { getSettings } from "../lib/settings";
import type { AppEnv } from "../types";
import { createSession, destroySession } from "./session";

type Profile = { providerUserId: string; email: string; name: string; avatarUrl: string | null };

const STATE_COOKIE = "ca_oauth_state";
const VERIFIER_COOKIE = "ca_oauth_verifier";

const redirectUri = (env: Env, provider: OAuthProvider) => `${env.APP_URL}/api/auth/${provider}/callback`;

function google(env: Env) {
  return new Google(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, redirectUri(env, "google"));
}

function github(env: Env) {
  return new GitHub(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET, redirectUri(env, "github"));
}

async function fetchGitHubProfile(accessToken: string): Promise<Profile> {
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "code-arena",
  };
  const [userRes, emailsRes] = await Promise.all([
    fetch("https://api.github.com/user", { headers }),
    fetch("https://api.github.com/user/emails", { headers }),
  ]);
  if (!userRes.ok || !emailsRes.ok) throw new Error("github_profile_failed");
  const user = (await userRes.json()) as { id: number; login: string; name: string | null; avatar_url: string };
  const emails = (await emailsRes.json()) as { email: string; primary: boolean; verified: boolean }[];
  const email = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
  if (!email) throw new Error("no_verified_email");
  return {
    providerUserId: String(user.id),
    email: email.email.toLowerCase(),
    name: user.name ?? user.login,
    avatarUrl: user.avatar_url,
  };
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

authRoutes.get("/me", (c) => {
  const u = c.var.user;
  if (!u) return c.json({ error: "unauthenticated" }, 401);
  return c.json({ id: u.id, name: u.name, email: u.email, avatarUrl: u.avatarUrl, role: u.role });
});

authRoutes.post("/logout", async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

authRoutes.get("/:provider", (c) => {
  const parsed = oauthProviderSchema.safeParse(c.req.param("provider"));
  if (!parsed.success) return c.notFound();
  const provider = parsed.data;

  const state = generateState();
  const cookieOpts = {
    httpOnly: true,
    secure: c.env.APP_URL.startsWith("https://"),
    sameSite: "Lax" as const,
    path: "/",
    maxAge: 600,
  };
  setCookie(c, STATE_COOKIE, state, cookieOpts);

  let url: URL;
  if (provider === "google") {
    const verifier = generateCodeVerifier();
    setCookie(c, VERIFIER_COOKIE, verifier, cookieOpts);
    url = google(c.env).createAuthorizationURL(state, verifier, ["openid", "profile", "email"]);
  } else {
    url = github(c.env).createAuthorizationURL(state, ["read:user", "user:email"]);
  }
  return c.redirect(url.toString());
});

authRoutes.get("/:provider/callback", async (c) => {
  const parsed = oauthProviderSchema.safeParse(c.req.param("provider"));
  if (!parsed.success) return c.notFound();
  const provider = parsed.data;

  const code = c.req.query("code");
  const state = c.req.query("state");
  const storedState = getCookie(c, STATE_COOKIE);
  const verifier = getCookie(c, VERIFIER_COOKIE);
  deleteCookie(c, STATE_COOKIE, { path: "/" });
  deleteCookie(c, VERIFIER_COOKIE, { path: "/" });

  const fail = (reason: string) => c.redirect(`/login?error=${encodeURIComponent(reason)}`);
  if (!code || !state || state !== storedState) return fail("invalid_state");

  let profile: Profile;
  try {
    if (provider === "google") {
      if (!verifier) return fail("invalid_state");
      const tokens = await google(c.env).validateAuthorizationCode(code, verifier);
      profile = googleProfileFromIdToken(tokens.idToken());
    } else {
      const tokens = await github(c.env).validateAuthorizationCode(code);
      profile = await fetchGitHubProfile(tokens.accessToken());
    }
  } catch (err) {
    console.error("oauth callback failed", provider, err);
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
      .where(and(eq(oauthAccounts.provider, provider), eq(oauthAccounts.providerUserId, profile.providerUserId)))
      .limit(1);

    let id = linked[0]?.userId;
    if (!id) {
      // Ghép theo email đã xác minh: cùng email → cùng tài khoản.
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
      await tx.insert(oauthAccounts).values({ provider, providerUserId: profile.providerUserId, userId: id });
    }
    // Email được thêm vào danh sách giảng viên sau khi đã đăng ký → nâng quyền ở lần đăng nhập kế tiếp.
    if (isTeacher) await tx.update(users).set({ role: "teacher" }).where(eq(users.id, id));
    return id;
  });

  await createSession(c, userId);
  return c.redirect("/");
});
