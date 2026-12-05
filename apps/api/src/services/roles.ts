import type { SettingsValues } from "@code-arena/shared";

/**
 * Lower-cased emails that have the teacher role: Settings -> accounts.teacherEmails plus BOOTSTRAP_TEACHER_EMAIL.
 * Everyone else is a student. This is the only source of truth for roles.
 */
export function teacherEmailList(accounts: SettingsValues["accounts"], env: Env): string[] {
  const emails = accounts.teacherEmails.map((e) => e.trim().toLowerCase());
  const bootstrap = env.BOOTSTRAP_TEACHER_EMAIL?.trim().toLowerCase();
  if (bootstrap) emails.push(bootstrap);
  return [...new Set(emails.filter(Boolean))];
}
