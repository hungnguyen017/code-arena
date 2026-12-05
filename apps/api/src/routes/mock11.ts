import { Hono } from "hono";
import { similarityScanAcceptedSchema, similarityScanResponseSchema } from "@code-arena/shared";
import { z } from "zod";
import { createMockScan, getMockScan, getMockScanRow } from "../similarity/mock-store";
import type { AppEnv } from "../types";
import { validator } from "hono-openapi";
import { returns, returnsRaw } from "../lib/validate";

/** HTTP giả lập API Nhóm 1.1 — mount tại /api/mock/1.1 (công khai, không cần đăng nhập). */
export const mock11Routes = new Hono<AppEnv>();

const requestSchema = z.object({
  assignment_id: z.string().min(1),
  language: z.enum(["cpp", "python"]),
  template_code: z.string(),
  submissions: z
    .array(z.object({ submission_id: z.string().min(1), student_id: z.string().min(1), source_code: z.string() }))
    .min(1),
});

mock11Routes.post(
  "/api/v1/similarity/scans",
  returns(similarityScanAcceptedSchema, { status: 202, summary: "Mock 1.1: tạo lượt quét" }),
  async (c, next) => (c.req.header("X-API-Key")?.trim() ? next() : c.json({ error: "missing_api_key" }, 401)),
  validator("json", requestSchema, (result, c) => {
    if (!result.success) {
      return c.json({ error: "bad_request", details: result.error.map((i) => `${(i.path ?? []).map((k) => (typeof k === "object" ? k.key : k)).join(".")}: ${i.message}`) }, 400);
    }
  }),
  async (c) => {
  const accepted = await createMockScan(c.get("db"), c.req.valid("json"), c.env.APP_URL);
  return c.json(accepted, 202);
  },
);

mock11Routes.get("/api/v1/similarity/scans/:scanId", returns(similarityScanResponseSchema, { summary: "Mock 1.1: kết quả quét" }), async (c) => {
  const r = await getMockScan(c.get("db"), c.req.param("scanId"));
  return r ? c.json(r) : c.json({ error: "not_found" }, 404);
});

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function codeBlock(code: string, ranges: { from_line: number; to_line: number }[]): string {
  return code
    .split("\n")
    .map((l, i) => {
      const n = i + 1;
      const hit = ranges.some((r) => n >= r.from_line && n <= r.to_line);
      return `<div class="l${hit ? " hit" : ""}"><span class="n">${n}</span><code>${esc(l) || "&nbsp;"}</code></div>`;
    })
    .join("");
}

mock11Routes.get("/reports/:scanId/:submissionId", returnsRaw("text/html", { summary: "Mock 1.1: báo cáo HTML" }), async (c) => {
  const row = await getMockScanRow(c.get("db"), c.req.param("scanId"));
  const sid = c.req.param("submissionId");
  const result = row?.ready ? row.results.find((r) => r.submission_id === sid) : undefined;
  const sub = row?.request.submissions.find((s) => s.submission_id === sid);
  if (!row || !result || !sub) return c.html("<!doctype html><meta charset=utf-8><p>Không tìm thấy báo cáo (hoặc scan chưa xong).</p>", 404);
  const other = row.request.submissions.find((s) => s.submission_id === result.matched_with_submission_id);

  const color = { low: "#1a7f37", medium: "#9a6700", high: "#cf222e" }[result.risk_level];
  const ranges = result.matched_lines.map((r) => `${r.from_line}–${r.to_line}`).join(", ") || "—";
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Báo cáo tương đồng — ${esc(sid)}</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#1f2328}h1{font-size:20px}.badge{display:inline-block;padding:2px 10px;border-radius:12px;color:#fff;background:${color};font-weight:600}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}.box{border:1px solid #d0d7de;border-radius:6px;overflow:auto}.box h2{font-size:14px;margin:0;padding:8px 12px;background:#f6f8fa;border-bottom:1px solid #d0d7de}
.l{display:flex;font:12px ui-monospace,Menlo,monospace;white-space:pre}.n{width:40px;text-align:right;padding-right:8px;color:#8c959f;user-select:none;flex:none}.hit{background:#fff1c2}.note{background:#f6f8fa;padding:10px 14px;border-radius:6px;margin:12px 0}</style></head><body>
<h1>Báo cáo tương đồng (Mock Nhóm 1.1)</h1>
<p>Bài <b>${esc(sid)}</b> (SV ${esc(sub.student_id)}) — độ giống tối đa <b>${result.max_similarity}%</b> <span class="badge">${result.risk_level}</span></p>
<div class="note">${esc(result.ai_explanation)}<br>Đoạn khớp trong bài này: ${esc(ranges)}</div>
<div class="cols"><div class="box"><h2>${esc(sid)} (SV ${esc(sub.student_id)})</h2>${codeBlock(sub.source_code, result.matched_lines)}</div>
<div class="box"><h2>${other ? `${esc(other.submission_id)} (SV ${esc(other.student_id)})` : "Không có bài tương đồng"}</h2>${other ? codeBlock(other.source_code, []) : ""}</div></div>
<p style="color:#656d76">Trang này do Mock 1.1 sinh ra để thử nghiệm.</p></body></html>`;
  return c.html(html);
});
