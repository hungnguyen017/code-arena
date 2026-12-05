import { randomToken, sha256Hex } from "../lib/crypto";
import type { Repositories, UserRow } from "../repositories";
import { teacherEmailList } from "./roles";
import type { SettingsService } from "./settings";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Sliding expiry: a session used when less than this much time is left is extended to a full TTL again. */
const SESSION_RENEW_BELOW_MS = SESSION_TTL_MS / 2;

export type OAuthProfile = { provider: "google"; providerUserId: string; email: string; name: string; avatarUrl: string | null };

export type AuthService = ReturnType<typeof createAuthService>;

export function createAuthService(repos: Repositories, settings: SettingsService, env: Env) {
  return {
    /**
     * User of a session cookie token, or null if missing/expired.
     * Renews the session when it is past half its lifetime; `renewedUntil` tells the caller to refresh the cookie.
     */
    async userForSession(token: string): Promise<{ user: UserRow; renewedUntil: Date | null } | null> {
      const id = await sha256Hex(token);
      const found = await repos.users.findBySession(id);
      if (!found) return null;
      if (found.expiresAt.getTime() - Date.now() >= SESSION_RENEW_BELOW_MS) return { user: found.user, renewedUntil: null };
      const renewedUntil = new Date(Date.now() + SESSION_TTL_MS);
      await repos.users.extendSession(id, renewedUntil);
      return { user: found.user, renewedUntil };
    },

    /** Cron: remove expired sessions. */
    async purgeExpiredSessions(): Promise<number> {
      return repos.users.deleteExpiredSessions();
    },

    /** Creates a session; the raw token goes into the cookie, only its hash is stored. */
    async createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
      const token = randomToken();
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
      await repos.users.insertSession({ id: await sha256Hex(token), userId, expiresAt });
      return { token, expiresAt };
    },

    async destroySession(token: string) {
      await repos.users.deleteSession(await sha256Hex(token));
    },

    /**
     * Finds or creates the user for a verified OAuth profile and returns its id.
     * The role always follows the teacher list (Settings -> accounts + BOOTSTRAP_TEACHER_EMAIL), so removing an email demotes it;
     * name and avatar are refreshed from the provider on every sign-in.
     */
    async signIn(profile: OAuthProfile): Promise<string> {
      const isTeacher = teacherEmailList(await settings.get("accounts"), env).includes(profile.email);
      const role = isTeacher ? "teacher" : "student";

      return repos.transaction(async (tx) => {
        let id = await tx.users.findLinkedUserId(profile.provider, profile.providerUserId);
        if (!id) {
          // Match by verified email: same email -> same account.
          id =
            (await tx.users.findIdByEmail(profile.email)) ??
            (await tx.users.insert({
              email: profile.email,
              name: profile.name,
              avatarUrl: profile.avatarUrl,
              role,
            }));
          await tx.users.linkOAuth(profile.provider, profile.providerUserId, id);
        }
        await tx.users.updateProfile(id, { name: profile.name, avatarUrl: profile.avatarUrl, role });
        return id;
      });
    },
  };
}
