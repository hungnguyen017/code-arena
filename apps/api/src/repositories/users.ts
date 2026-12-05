import { and, eq, gt, inArray, lte, notInArray, sql } from "drizzle-orm";
import { oauthAccounts, sessions, users } from "../db/schema";
import type { Executor } from "./db";

export type UserRow = typeof users.$inferSelect;
type Provider = (typeof oauthAccounts.$inferInsert)["provider"];

/** users, sessions, oauth_accounts. */
export function usersRepository(db: Executor) {
  return {
    /** User owning a non-expired session (`sessionId` = hashed token), with the session expiry. */
    async findBySession(sessionId: string): Promise<{ user: UserRow; expiresAt: Date } | null> {
      const rows = await db
        .select({ user: users, expiresAt: sessions.expiresAt })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(and(eq(sessions.id, sessionId), gt(sessions.expiresAt, new Date())))
        .limit(1);
      return rows[0] ?? null;
    },

    async extendSession(sessionId: string, expiresAt: Date) {
      await db.update(sessions).set({ expiresAt }).where(eq(sessions.id, sessionId));
    },

    /** Deletes expired sessions; returns how many were removed. */
    async deleteExpiredSessions(): Promise<number> {
      const rows = await db.delete(sessions).where(lte(sessions.expiresAt, new Date())).returning({ id: sessions.id });
      return rows.length;
    },

    async insertSession(values: { id: string; userId: string; expiresAt: Date }) {
      await db.insert(sessions).values(values);
    },

    async deleteSession(sessionId: string) {
      await db.delete(sessions).where(eq(sessions.id, sessionId));
    },

    async findLinkedUserId(provider: Provider, providerUserId: string): Promise<string | undefined> {
      const [row] = await db
        .select({ userId: oauthAccounts.userId })
        .from(oauthAccounts)
        .where(and(eq(oauthAccounts.provider, provider), eq(oauthAccounts.providerUserId, providerUserId)))
        .limit(1);
      return row?.userId;
    },

    async findIdByEmail(email: string): Promise<string | undefined> {
      const [row] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      return row?.id;
    },

    async insert(values: typeof users.$inferInsert): Promise<string> {
      const [row] = await db.insert(users).values(values).returning({ id: users.id });
      return row!.id;
    },

    async linkOAuth(provider: Provider, providerUserId: string, userId: string) {
      await db.insert(oauthAccounts).values({ provider, providerUserId, userId });
    },

    /** Refreshes name/avatar from the identity provider and sets the role. */
    async updateProfile(id: string, values: { name: string; avatarUrl: string | null; role: UserRow["role"] }) {
      await db.update(users).set(values).where(eq(users.id, id));
    },

    /**
     * Makes roles match the teacher list: emails in `teacherEmails` (lower-case) become teachers, everyone else students.
     * Returns the number of users whose role changed.
     */
    async syncRoles(teacherEmails: string[]): Promise<number> {
      const email = sql<string>`lower(${users.email})`;
      const promoted = teacherEmails.length
        ? await db
            .update(users)
            .set({ role: "teacher" })
            .where(and(inArray(email, teacherEmails), eq(users.role, "student")))
            .returning({ id: users.id })
        : [];
      const demoted = await db
        .update(users)
        .set({ role: "student" })
        .where(and(eq(users.role, "teacher"), teacherEmails.length ? notInArray(email, teacherEmails) : undefined))
        .returning({ id: users.id });
      return promoted.length + demoted.length;
    },
  };
}
