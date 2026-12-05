import {
  publicSettingsSchema,
  settingsSections,
  settingsTestResultSchema,
  settingsUpdateSchema,
  type SettingsSection,
  type SettingsTestResult,
} from "@code-arena/shared";
import { Hono } from "hono";
import { requireTeacher } from "../auth/session";
import { getPublicSettings, getSettings, saveSettings } from "../lib/settings";
import { createSandboxRunner, SandboxError } from "../sandbox";
import { returns } from "../lib/validate";
import type { AppEnv } from "../types";
import { describeRoute, resolver } from "hono-openapi";
import { z } from "zod";

const isSection = (s: string): s is SettingsSection => (settingsSections as string[]).includes(s);

const HELLO = {
  python: { source: 'name = input()\nprint(f"Hello, {name}!")', stdin: "Code Arena", expected: "Hello, Code Arena!" },
  cpp: {
    source: '#include <iostream>\n#include <string>\nint main(){std::string s; std::getline(std::cin, s); std::cout << "Hello, " << s << "!\\n";}',
    stdin: "Code Arena",
    expected: "Hello, Code Arena!",
  },
} as const;

export const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.use("*", requireTeacher);

settingsRoutes.get("/", returns(publicSettingsSchema, { summary: "View settings (secrets masked)" }), async (c) => c.json(await getPublicSettings(c.var.db, c.env)));

settingsRoutes.put(
  "/:section",
  describeRoute({
    summary: "Save one settings group",
    requestBody: {
      content: { "application/json": { schema: resolver(z.union(settingsSections.map((k) => settingsUpdateSchema(k)))) } },
    },
    responses: { 200: { description: "OK", content: { "application/json": { schema: resolver(publicSettingsSchema) } } } },
  }),
  async (c) => {
  const section = c.req.param("section");
  if (!isSection(section)) return c.notFound();
  const parsed = settingsUpdateSchema(section).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "validation_error", issues: parsed.error.issues }, 400);
  await saveSettings(c.var.db, c.env, section, parsed.data, c.var.user!.id);
  return c.json(await getPublicSettings(c.var.db, c.env));
  },
);

settingsRoutes.post("/test/llm", returns(settingsTestResultSchema, { summary: "Test LLM connection" }), async (c) => {
  const cfg = await getSettings(c.var.db, c.env, "llm");
  if (!cfg.apiKey) return c.json<SettingsTestResult>({ ok: false, message: "Chưa nhập API key." });
  try {
    const res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/models`, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
    });
    if (!res.ok) {
      const msg = res.status === 401 ? "API key không hợp lệ." : `Lỗi ${res.status}: ${(await res.text()).slice(0, 200)}`;
      return c.json<SettingsTestResult>({ ok: false, message: msg });
    }
    const body = (await res.json()) as { data?: { id: string }[] };
    const models = (body.data ?? []).map((m) => m.id).sort();
    return c.json<SettingsTestResult>({ ok: true, message: `Kết nối thành công, ${models.length} model.`, models });
  } catch (err) {
    return c.json<SettingsTestResult>({ ok: false, message: `Không kết nối được: ${String(err)}` });
  }
});

settingsRoutes.post("/test/sandbox", returns(settingsTestResultSchema, { summary: "Test sandbox connection" }), async (c) => {
  const cfg = await getSettings(c.var.db, c.env, "sandbox");
  try {
    const runner = createSandboxRunner(cfg);
    const limits = { timeLimitMs: cfg.defaultTimeLimitMs, memoryLimitMb: cfg.defaultMemoryLimitMb };
    const lines: string[] = [];
    let ok = true;
    for (const lang of ["python", "cpp"] as const) {
      const t = HELLO[lang];
      const r = await runner.runOnce(lang, t.source, t.stdin, limits);
      const pass = r.verdict === "OK" && r.stdout.trim() === t.expected;
      ok &&= pass;
      lines.push(`${lang === "cpp" ? "C++" : "Python"}: ${pass ? "OK" : `${r.verdict} ${r.stderr.slice(0, 120)}`} (${r.timeMs ?? "?"} ms)`);
    }
    return c.json<SettingsTestResult>({ ok, message: lines.join(" · ") });
  } catch (err) {
    const msg = err instanceof SandboxError ? err.message : String(err);
    return c.json<SettingsTestResult>({ ok: false, message: msg });
  }
});

settingsRoutes.post("/test/similarity", returns(settingsTestResultSchema, { summary: "Test Group 1.1 connection" }), async (c) => {
  const cfg = await getSettings(c.var.db, c.env, "similarity");
  if (cfg.useMock) return c.json<SettingsTestResult>({ ok: true, message: "Đang dùng Mock 1.1 (không gọi ra ngoài)." });
  if (!cfg.baseUrl) return c.json<SettingsTestResult>({ ok: false, message: "Chưa nhập Base URL của Nhóm 1.1." });
  try {
    // API 1.1 has no health endpoint: ask for a nonexistent scan; 404 = server is up and the key was accepted.
    const res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/api/v1/similarity/scans/__ping__`, {
      headers: { "X-API-Key": cfg.apiKey },
    });
    if (res.status === 401 || res.status === 403) {
      return c.json<SettingsTestResult>({ ok: false, message: `X-API-Key bị từ chối (${res.status}).` });
    }
    if (res.status >= 500) return c.json<SettingsTestResult>({ ok: false, message: `Server 1.1 lỗi ${res.status}.` });
    return c.json<SettingsTestResult>({ ok: true, message: `Kết nối được Nhóm 1.1 (HTTP ${res.status}).` });
  } catch (err) {
    return c.json<SettingsTestResult>({ ok: false, message: `Không kết nối được: ${String(err)}` });
  }
});
