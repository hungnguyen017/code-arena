#!/usr/bin/env node
/**
 * LLM stub: emulates the OpenAI API (Chat Completions) to demo the AI Harness without an API key.
 * No external dependencies.
 *
 * Run:
 *   node apps/api/scripts/llm-stub.mjs            # default port 8899
 *   PORT=9000 node apps/api/scripts/llm-stub.mjs   # or: node apps/api/scripts/llm-stub.mjs 9000
 * Then in Settings → LLM:
 *   Base URL: http://localhost:8899/v1   API key: stub   Model: stub-grader
 *
 * Behavior:
 *   GET  /v1/models            → fake model list (stub-grader).
 *   POST /v1/chat/completions  →
 *     - has `tools` and no message with role "tool" yet → returns tool_calls calling all 3 tools;
 *     - otherwise → returns grading JSON valid for the schema:
 *         criterion keys come from the enum in response_format.json_schema (or from the rubric block),
 *         max scores come from the rubric block in the user message: "- [key] Tên — tối đa X điểm: ...",
 *         correctness criterion (key contains correct/dung/test/accura… or the first criterion) = max × passed/total
 *           (passed/total from the xem_ket_qua_chay_test tool result or the "Số test đạt: p/t" line),
 *         other criteria = 80% of max score (rounded to 0.25);
 *         if the lay_bao_cao_tu_nhom_1_1 tool result has flagged = true → plagiarism_flag = true and
 *           viva_question_count questions targeting the first matched_lines range.
 *   STUB_DELAY_MS=500 to simulate latency.
 */
import { createServer } from "node:http";

const PORT = Number(process.argv[2] ?? process.env.PORT ?? 8899);
const DELAY = Number(process.env.STUB_DELAY_MS ?? 0);
const MODEL = "stub-grader";
const TOOL_NAMES = ["xem_ket_qua_chay_test", "xem_thong_so_code", "lay_bao_cao_tu_nhom_1_1"];

const round = (x, step = 0.25) => Math.round(x / step) * step;
const approxTokens = (s) => Math.ceil(String(s ?? "").length / 4);

function textOf(m) {
  if (typeof m.content === "string") return m.content;
  if (Array.isArray(m.content)) return m.content.map((p) => p.text ?? "").join("\n");
  return "";
}

function parseRubric(userText) {
  const out = [];
  const re = /^- \[([a-z][a-z0-9_]*)\] (.*?) — tối đa ([\d.]+) điểm/gm;
  for (let m; (m = re.exec(userText)); ) out.push({ key: m[1], name: m[2], max: Number(m[3]) });
  return out;
}

function toolResult(messages, name) {
  const callIds = new Set();
  for (const m of messages) for (const c of m.tool_calls ?? []) if (c.function?.name === name) callIds.add(c.id);
  const res = [...messages].reverse().find((m) => m.role === "tool" && callIds.has(m.tool_call_id));
  if (!res) return null;
  try {
    return JSON.parse(textOf(res));
  } catch {
    return null;
  }
}

function buildGrading(body) {
  const messages = body.messages ?? [];
  const userText = messages.filter((m) => m.role === "user").map(textOf).join("\n");
  const rubric = parseRubric(userText);
  const enumKeys = body.response_format?.json_schema?.schema?.properties?.criteria?.items?.properties?.key?.enum;
  const keys = Array.isArray(enumKeys) && enumKeys.length ? enumKeys : rubric.map((r) => r.key);
  const maxOf = (k) => rubric.find((r) => r.key === k)?.max ?? 10 / Math.max(1, keys.length);

  const tests = toolResult(messages, "xem_ket_qua_chay_test");
  let passed = tests?.passed;
  let total = tests?.total;
  if (passed === undefined) {
    const m = /Số test đạt: (\d+)\/(\d+)/.exec(userText);
    if (m) [passed, total] = [Number(m[1]), Number(m[2])];
  }
  const rate = total ? passed / total : null;
  const correctKey = keys.find((k) => /correct|dung|đúng|test|accura|chinh_xac/i.test(k)) ?? keys[0];

  const criteria = keys.map((key) => {
    const max = maxOf(key);
    if (key === correctKey && rate !== null) {
      return { key, reasoning: `Đạt ${passed}/${total} test trong sandbox nên điểm tỉ lệ với số test đạt.`, max_score: max, score: round(max * rate) };
    }
    return { key, reasoning: "Code tương đối rõ ràng; còn vài điểm có thể cải thiện (stub).", max_score: max, score: round(max * 0.8) };
  });
  const total_score = Math.round(criteria.reduce((s, c) => s + c.score, 0) * 100) / 100;

  const sim = toolResult(messages, "lay_bao_cao_tu_nhom_1_1");
  const flagged = sim?.flagged === true;
  const viva_questions = [];
  if (flagged) {
    const r = sim.matched_lines?.[0] ?? { from_line: 1, to_line: 1 };
    const n = sim.viva_question_count ?? 2;
    for (let i = 0; i < n; i++) {
      viva_questions.push({
        question: `[stub] Câu ${i + 1}: Em hãy giải thích đoạn code từ dòng ${r.from_line} đến ${r.to_line} làm gì và vì sao em viết như vậy?`,
        target_lines: { from_line: r.from_line, to_line: r.to_line },
        expected_answer: `Sinh viên mô tả đúng mục đích và luồng xử lý của các dòng ${r.from_line}–${r.to_line}.`,
      });
    }
  }

  return {
    criteria,
    total_score,
    feedback_for_student: {
      strengths: [rate === null ? "Bài làm có cấu trúc rõ ràng." : `Chương trình đạt ${passed}/${total} test.`],
      weaknesses: rate !== null && rate < 1 ? ["Còn một số test chưa đạt; hãy xem lại các trường hợp biên."] : [],
      suggestions: ["Tự viết thêm test cho trường hợp biên và chú thích các đoạn xử lý chính."],
    },
    plagiarism_flag: flagged,
    viva_questions,
  };
}

function completion(body, message, finish) {
  const prompt = approxTokens(JSON.stringify(body.messages ?? []));
  const out = approxTokens(message.content ?? JSON.stringify(message.tool_calls ?? []));
  return {
    id: `chatcmpl-stub-${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: body.model ?? MODEL,
    choices: [{ index: 0, message: { role: "assistant", refusal: null, ...message }, finish_reason: finish }],
    usage: { prompt_tokens: prompt, completion_tokens: out, total_tokens: prompt + out },
  };
}

function handleChat(body) {
  const messages = body.messages ?? [];
  const hasToolResults = messages.some((m) => m.role === "tool");
  if (Array.isArray(body.tools) && body.tools.length && !hasToolResults && body.tool_choice !== "none") {
    const available = new Set(body.tools.map((t) => t.function?.name));
    const tool_calls = TOOL_NAMES.filter((n) => available.has(n)).map((name, i) => ({
      id: `call_stub_${Date.now()}_${i}`,
      type: "function",
      function: { name, arguments: "{}" },
    }));
    return completion(body, { content: null, tool_calls }, "tool_calls");
  }
  return completion(body, { content: JSON.stringify(buildGrading(body)) }, "stop");
}

function send(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(obj));
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname.replace(/\/+$/, "");
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "GET,POST" });
    return res.end();
  }
  if (req.method === "GET" && (path === "/v1/models" || path === "/models")) {
    return send(res, 200, { object: "list", data: [{ id: MODEL, object: "model", created: 0, owned_by: "stub" }] });
  }
  if (req.method === "POST" && (path === "/v1/chat/completions" || path === "/chat/completions")) {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return send(res, 400, { error: { message: "invalid JSON body", type: "invalid_request_error" } });
      }
      setTimeout(() => {
        try {
          const out = handleChat(body);
          console.log(`[llm-stub] ${new Date().toISOString()} ${body.model} msgs=${body.messages?.length ?? 0} → ${out.choices[0].finish_reason}`);
          send(res, 200, out);
        } catch (e) {
          send(res, 500, { error: { message: String(e), type: "server_error" } });
        }
      }, DELAY);
    });
    return;
  }
  send(res, 404, { error: { message: `not found: ${req.method} ${url.pathname}`, type: "invalid_request_error" } });
});

server.listen(PORT, () => console.log(`[llm-stub] listening on http://localhost:${PORT}/v1 (model ${MODEL})`));
