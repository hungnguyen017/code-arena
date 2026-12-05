import { meSchema, type Me, type PublicSettings, type SettingsSection, type SettingsTestResult } from "@code-arena/shared";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`API ${status}`);
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export async function fetchMe(): Promise<Me | null> {
  try {
    return meSchema.parse(await request("/auth/me"));
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
}

export const logout = () => request<{ ok: true }>("/auth/logout", { method: "POST" });

export const getSettings = () => request<PublicSettings>("/settings");

export const saveSettings = (section: SettingsSection, body: Record<string, unknown>) =>
  request<PublicSettings>(`/settings/${section}`, { method: "PUT", body: JSON.stringify(body) });

export const testSettings = (kind: "llm" | "sandbox" | "similarity") =>
  request<SettingsTestResult>(`/settings/test/${kind}`, { method: "POST" });

/** Extract a readable error message from an API validation error. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    const body = err.body as { issues?: { path: (string | number)[]; message: string }[]; error?: string } | null;
    if (body?.issues?.length) return body.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    if (body?.error) return body.error;
  }
  return err instanceof Error ? err.message : String(err);
}
