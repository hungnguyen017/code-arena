import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GradingContext, GradingOutput } from "@code-arena/shared";
import { checkGradingOutput, gradeSubmission, type GradeOptions, type GradeResult } from "../src/ai/index";
import { SYSTEM_PROMPTS } from "../src/ai/prompts";

function ok(name: string, cond: boolean, detail?: unknown) {
  expect(cond, `${name}${detail !== undefined ? "\n" + (typeof detail === "string" ? detail : JSON.stringify(detail, null, 1)) : ""}`).toBe(true);
}
const has = (errs: string[], re: RegExp) => errs.some((e) => re.test(e));

// ---------------------------------------------------------------- fixtures

const SRC = `#include <bits/stdc++.h>
using namespace std;

int main() {
    int n;
    cin >> n;
    vector<long long> a(n);
    for (int i = 0; i < n; i++) cin >> a[i];
    long long best = a[0], cur = 0;
    for (int i = 0; i < n; i++) {
        cur += a[i];
        if (cur > best) best = cur;
        if (cur < 0) cur = 0;
    }
    cout << best << endl;
    return 0;
}
`;

const REF = `#include <bits/stdc++.h>
using namespace std;
int main() {
    int n; cin >> n;
    long long best = LLONG_MIN, cur = 0;
    for (int i = 0; i < n; i++) {
        long long x; cin >> x;
        cur = max(x, cur + x);
        best = max(best, cur);
    }
    cout << best << "\\n";
}
`;

function makeCtx(over: Partial<GradingContext> = {}): GradingContext {
  return {
    assignment: {
      code: "B01",
      title: "Dãy con có tổng lớn nhất",
      statementMd: "Cho dãy n số nguyên, in ra tổng lớn nhất của một dãy con liên tiếp khác rỗng.",
      language: "cpp",
      referenceSolution: REF,
    },
    rubric: [
      { key: "correctness", name: "Tính đúng đắn", description: "Đúng các test", maxPoints: 6 },
      { key: "efficiency", name: "Hiệu năng", description: "Độ phức tạp hợp lý", maxPoints: 2 },
      { key: "code_quality", name: "Chất lượng code", description: "Dễ đọc, đặt tên tốt", maxPoints: 2 },
    ],
    submission: { id: "sub-1", sourceCode: SRC },
    tests: {
      passed: 8,
      total: 10,
      compileError: null,
      runs: Array.from({ length: 10 }, (_, i) => ({
        ord: i + 1,
        isSample: i < 2,
        verdict: i < 8 ? ("AC" as const) : ("WA" as const),
        timeMs: 10 + i,
        memoryKb: 1024,
      })),
    },
    metrics: {
      loc: 17,
      sloc: 15,
      commentLines: 0,
      maxNestingDepth: 3,
      functionCount: 1,
      longestFunctionLines: 14,
      styleIssues: [{ line: 1, rule: "bits-stdcpp", message: "Tránh #include <bits/stdc++.h>" }],
    },
    similarity: null,
    flagged: false,
    vivaQuestionCount: 3,
    ...over,
  };
}

const flaggedCtx = () =>
  makeCtx({
    flagged: true,
    vivaQuestionCount: 2,
    similarity: {
      submission_id: "sub-1",
      student_id: "st-1",
      max_similarity: 91,
      matched_with_submission_id: "sub-9",
      matched_lines: [
        { from_line: 9, to_line: 14 },
        { from_line: 15, to_line: 16 },
      ],
      ai_explanation: "Vòng lặp Kadane giống hệt bài sub-9.",
      risk_level: "high",
      report_url: "https://example.test/r/1",
    },
  });

function goodOutput(over: Partial<GradingOutput> = {}): GradingOutput {
  return {
    criteria: [
      { key: "correctness", reasoning: "Đạt 8/10 test; sai 2 test toàn số âm.", max_score: 6, score: 4.8 },
      { key: "efficiency", reasoning: "Thuật toán O(n), không có TLE.", max_score: 2, score: 2 },
      { key: "code_quality", reasoning: "Tên biến rõ; dùng bits/stdc++.h (dòng 1).", max_score: 2, score: 1.5 },
    ],
    total_score: 8.3,
    feedback_for_student: {
      strengths: ["Bạn đã dùng thuật toán tuyến tính, chạy nhanh trên mọi test."],
      weaknesses: ["Chương trình sai khi mọi phần tử đều âm (test 9, 10): cách đặt lại tổng tạm ở dòng 13 bỏ mất trường hợp này."],
      suggestions: [
        "Hãy thử tự chạy tay với dãy toàn số âm và xem giá trị của biến best thay đổi thế nào.",
        "Nên include đúng các thư viện cần dùng thay vì bits/stdc++.h.",
      ],
    },
    plagiarism_flag: false,
    viva_questions: [],
    ...over,
  };
}

const vivaGood = [
  {
    question: "Vì sao em đặt cur = 0 khi cur < 0 ở dòng 13?",
    target_lines: { from_line: 10, to_line: 14 },
    expected_answer: "Đoạn con có tổng âm không giúp tăng tổng về sau nên bắt đầu lại; đây là ý tưởng thuật toán Kadane.",
  },
  {
    question: "Dòng 15 in ra gì nếu mọi số đều âm?",
    target_lines: { from_line: 15, to_line: 15 },
    expected_answer: "In ra phần tử lớn nhất vì best khởi tạo bằng a[0].",
  },
];

describe("checkGradingOutput", () => {
  it("validates totals, scores, keys, leaks and viva rules", () => {
  const ctx = makeCtx();
  ok("check: valid output has no errors", checkGradingOutput(ctx, goodOutput()).length === 0, checkGradingOutput(ctx, goodOutput()));

  let e = checkGradingOutput(ctx, goodOutput({ total_score: 9 }));
  ok("check: wrong total detected", has(e, /total_score = 9 không bằng tổng/), e);

  const o1 = goodOutput();
  o1.criteria[1]!.score = 3;
  o1.total_score = 9.3;
  e = checkGradingOutput(ctx, o1);
  ok("check: score above max", has(e, /"efficiency" = 3 vượt điểm tối đa 2/) && e.length === 1, e);

  const o2 = goodOutput();
  o2.criteria[0]!.score = -1;
  o2.total_score = 2.5;
  ok("check: negative score", has(checkGradingOutput(ctx, o2), /không hợp lệ \(phải ≥ 0\)/));

  const o3 = goodOutput();
  o3.criteria[2]!.max_score = 3;
  ok("check: max_score mismatch", has(checkGradingOutput(ctx, o3), /max_score của "code_quality" phải bằng 2/));

  const o4 = goodOutput();
  o4.criteria = [o4.criteria[0]!, o4.criteria[0]!, { key: "style", reasoning: "x", max_score: 2, score: 1.5 }];
  o4.total_score = 11.1;
  e = checkGradingOutput(ctx, o4);
  ok(
    "check: duplicate / extra / missing keys",
    has(e, /"correctness" bị lặp/) && has(e, /"style" không có trong rubric/) && has(e, /Thiếu tiêu chí "efficiency"/) && has(e, /Thiếu tiêu chí "code_quality"/) && has(e, /vượt tổng điểm tối đa 10/),
    e,
  );

  ok("check: total within 0.01 tolerated", checkGradingOutput(ctx, goodOutput({ total_score: 8.305 })).length === 0);

  // anti-leak
  const fence = goodOutput();
  fence.feedback_for_student.suggestions = ["Sửa như sau:\n```cpp\ncur = max(x, cur + x);\n```"];
  ok("leak: code fence in suggestions", has(checkGradingOutput(ctx, fence), /suggestions\[0\] chứa khối code/));

  const lines = goodOutput();
  lines.feedback_for_student.weaknesses = ["Nên viết:\nlong long x; cin >> x;\ncur = max(x, cur + x);\nbest = max(best, cur);"];
  ok("leak: 3 consecutive code lines", has(checkGradingOutput(ctx, lines), /weaknesses\[0\] chứa 3 dòng code liên tiếp/), checkGradingOutput(ctx, lines));

  const inline = goodOutput();
  inline.feedback_for_student.suggestions = ["Gợi ý: for (int i=0;i<n;i++){ cur = max(a[i], cur + a[i]); best = max(best, cur); }"];
  ok("leak: inline code on one line", has(checkGradingOutput(ctx, inline), /code viết liền/), checkGradingOutput(ctx, inline));

  const reasoningFence = goodOutput();
  reasoningFence.criteria[0]!.reasoning = "Đúng 8/10.\n```\nint main(){}\n```";
  ok("leak: code fence in criterion reasoning", has(checkGradingOutput(ctx, reasoningFence), /criteria\[correctness\]\.reasoning chứa khối code/));

  const overlap = goodOutput();
  overlap.feedback_for_student.suggestions = [
    "Ý tưởng đúng là long long best = LLONG_MIN, cur = 0 rồi với mỗi x thì cur = max(x, cur + x) và best = max(best, cur) là xong",
  ];
  e = checkGradingOutput(ctx, overlap);
  ok("leak: overlap with reference solution", has(e, /trùng \d+ token với lời giải mẫu/), e);
  ok(
    "leak: same text OK when there is no reference solution",
    !has(checkGradingOutput(makeCtx({ assignment: { ...ctx.assignment, referenceSolution: null } }), overlap), /lời giải mẫu/),
  );

  const prose = goodOutput();
  prose.feedback_for_student.suggestions = [
    "Khi tất cả phần tử đều âm, kết quả phải là phần tử lớn nhất; hãy kiểm tra lại cách khởi tạo và cập nhật tổng tạm.",
    "Tên biến `cur` và `best` dễ hiểu; có thể thêm chú thích ngắn cho vòng lặp ở dòng 10–14.",
    "Độ phức tạp O(n) là tối ưu cho bài này.",
  ];
  ok("leak: normal Vietnamese prose is not flagged", checkGradingOutput(ctx, prose).length === 0, checkGradingOutput(ctx, prose));

  // viva / plagiarism
  ok("flag: flag mismatch detected", has(checkGradingOutput(ctx, goodOutput({ plagiarism_flag: true })), /plagiarism_flag phải là false/));
  ok("flag: viva when not flagged", has(checkGradingOutput(ctx, goodOutput({ viva_questions: vivaGood })), /viva_questions phải rỗng/));
  ok(
    "flag: plagiarism checks skipped with { plagiarism: false }",
    checkGradingOutput(ctx, goodOutput({ plagiarism_flag: true, viva_questions: vivaGood }), { plagiarism: false }).length === 0,
  );

  const fctx = flaggedCtx();
  e = checkGradingOutput(fctx, goodOutput({ plagiarism_flag: true, viva_questions: vivaGood }));
  ok("flag: valid viva for flagged submission", e.length === 0, e);
  e = checkGradingOutput(fctx, goodOutput({ plagiarism_flag: false, viva_questions: [] }));
  ok("flag: flagged but no viva", has(e, /plagiarism_flag phải là true/) && has(e, /cần đúng 2 câu hỏi/), e);
  e = checkGradingOutput(
    fctx,
    goodOutput({
      plagiarism_flag: true,
      viva_questions: [
        { ...vivaGood[0]!, target_lines: { from_line: 3, to_line: 6 } },
        { ...vivaGood[1]!, target_lines: { from_line: 15, to_line: 40 }, expected_answer: " " },
      ],
    }),
  );
  ok(
    "flag: target_lines outside matched ranges / beyond code / empty answer",
    has(e, /\[0\]\.target_lines 3-6 không nằm trong đoạn nghi vấn/) && has(e, /\[1\]\.target_lines 15-40 không hợp lệ/) && has(e, /\[1\]\.expected_answer trống/),
    e,
  );
  e = checkGradingOutput(
    fctx,
    goodOutput({ plagiarism_flag: true, viva_questions: [vivaGood[0]!, { ...vivaGood[1]!, target_lines: { from_line: 14, to_line: 15 } }] }),
  );
  ok("flag: range spanning two matched blocks rejected", has(e, /14-15 không nằm trong/), e);
  e = checkGradingOutput(fctx, goodOutput({ plagiarism_flag: true, viva_questions: [vivaGood[0]!, { ...vivaGood[1]!, expected_answer: `Lời giải đúng:\n${REF}` }] }));
  ok("leak: viva expected_answer with full reference solution", has(e, /expected_answer chứa (đoạn code dài|gần như toàn bộ lời giải mẫu)/), e);
  e = checkGradingOutput(
    fctx,
    goodOutput({ plagiarism_flag: true, viva_questions: [vivaGood[0]!, { ...vivaGood[1]!, expected_answer: "Dòng 12 `if (cur > best) best = cur;` cập nhật kết quả tốt nhất." }] }),
  );
  ok("flag: viva expected_answer may quote a code line", e.length === 0, e);
  });
});

// ---------------------------------------------------------------- fetch stub

type Scripted = { status?: number; body?: unknown; text?: string; throws?: string };
type Captured = { url: string; headers: Record<string, string>; body: any };

let script: Scripted[] = [];
let requests: Captured[] = [];
const realFetch = globalThis.fetch;

const stubFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = Object.fromEntries(new Headers(init?.headers).entries());
  requests.push({ url: String(input), headers, body: JSON.parse(String(init?.body)) });
  const next = script.shift();
  if (!next) throw new Error("fetch stub: script exhausted");
  if (next.throws) throw new TypeError(next.throws);
  const text = next.text ?? JSON.stringify(next.body);
  return new Response(text, { status: next.status ?? 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;
beforeAll(() => { globalThis.fetch = stubFetch; });
afterAll(() => { globalThis.fetch = realFetch; });

let tc = 0;
const completion = (content: string | null, usage = { prompt_tokens: 100, completion_tokens: 20 }, finish = "stop"): Scripted => ({
  body: { choices: [{ finish_reason: finish, message: { role: "assistant", content } }], usage },
});
const json = (o: unknown) => completion(JSON.stringify(o));
const toolCalls = (names: string[]): Scripted => ({
  body: {
    choices: [
      {
        finish_reason: "tool_calls",
        message: { role: "assistant", content: null, tool_calls: names.map((n) => ({ id: `call_${++tc}`, type: "function", function: { name: n, arguments: "{}" } })) },
      },
    ],
    usage: { prompt_tokens: 50, completion_tokens: 10 },
  },
});
const ALL_TOOLS = ["xem_ket_qua_chay_test", "xem_thong_so_code", "lay_bao_cao_tu_nhom_1_1"];

const opts = (plan: "A" | "B" | "C", over: Partial<GradeOptions> = {}): GradeOptions => ({
  plan,
  promptVersion: plan === "A" ? "v1" : plan === "B" ? "v2" : "v3",
  llm: { baseUrl: "https://llm.test/v1/", apiKey: "sk-test", model: "gpt-test", temperature: 0.2 },
  maxRetries: 2,
  retryBackoffMs: 1,
  ...over,
});

async function run(ctx: GradingContext, o: GradeOptions, s: Scripted[]): Promise<GradeResult> {
  script = s;
  requests = [];
  let r: GradeResult;
  try {
    r = await gradeSubmission(ctx, o);
  } catch (e) {
    ok("gradeSubmission must never throw", false, String(e));
    throw e;
  }
  if (script.length) console.log(`   (note: ${script.length} scripted responses unused)`);
  return r;
}

describe("gradeSubmission", () => {
it("Plan C: tool round → wrong total → self-check → corrected", async () => {
  const ctx = makeCtx();
  const r = await run(ctx, opts("C"), [toolCalls(ALL_TOOLS), json(goodOutput({ total_score: 9.5 })), json(goodOutput())]);
  ok("C: success after correction", r.error === null && !r.selfCheckFailed && r.output?.total_score === 8.3, r);
  ok("C: attempts = 2 (grading rounds, not HTTP calls)", r.attempts === 2 && r.llmCalls === 3, { attempts: r.attempts, llmCalls: r.llmCalls });
  ok("C: selfCheckLog records violation then clean", r.selfCheckLog.length === 2 && has(r.selfCheckLog[0]!.errors, /total_score = 9.5/) && r.selfCheckLog[1]!.errors.length === 0, r.selfCheckLog);
  ok("C: tokens summed over all calls", r.promptTokens === 250 && r.completionTokens === 50, { p: r.promptTokens, c: r.completionTokens });
  ok("C: tools executed", JSON.stringify(r.toolCalls) === JSON.stringify(ALL_TOOLS), r.toolCalls);
  const [q1, q2, q3] = requests;
  ok("C: URL + bearer auth", q1!.url === "https://llm.test/v1/chat/completions" && q1!.headers.authorization === "Bearer sk-test", q1);
  ok("C: first request forces tool use and sends strict schema", q1!.body.tool_choice === "required" && q1!.body.tools.length === 3 && q1!.body.response_format.json_schema.strict === true);
  ok(
    "C: schema enum = rubric keys",
    JSON.stringify(q1!.body.response_format.json_schema.schema.properties.criteria.items.properties.key.enum) === JSON.stringify(["correctness", "efficiency", "code_quality"]),
  );
  ok("C: max_completion_tokens and temperature sent", q1!.body.max_completion_tokens > 0 && q1!.body.temperature === 0.2 && !("max_tokens" in q1!.body));
  ok("C: system prompt v3", q1!.body.messages[0].content === SYSTEM_PROMPTS.v3);
  const user = q1!.body.messages[1].content as string;
  ok("C: user message has numbered code + rubric, no inline test data", user.includes(" 9|     long long best") && user.includes("- [correctness] Tính đúng đắn — tối đa 6 điểm") && !user.includes("Số test đạt"), user);
  ok("C: reference solution never sent", !JSON.stringify(requests).includes("LLONG_MIN"));
  const toolMsgs = q2!.body.messages.filter((m: any) => m.role === "tool");
  ok("C: tool results appended", toolMsgs.length === 3 && JSON.parse(toolMsgs[0].content).passed === 8 && JSON.parse(toolMsgs[2].content).flagged === false, toolMsgs);
  ok("C: later rounds use tool_choice auto", q2!.body.tool_choice === "auto" && q3!.body.tool_choice === "auto");
  const last = q3!.body.messages.at(-1);
  ok("C: violations sent back as user message", last.role === "user" && last.content.includes("total_score = 9.5") && last.content.includes("TOÀN BỘ object JSON"), last);
});

it("Plan C: never fixed → selfCheckFailed, output kept", async () => {
  const bad = goodOutput({ total_score: 7 });
  const r = await run(makeCtx(), opts("C", { maxRetries: 2 }), [toolCalls(ALL_TOOLS), json(bad), json(bad), json(bad)]);
  ok("C: exhausted retries → selfCheckFailed + output kept + error", r.selfCheckFailed && r.output !== null && r.attempts === 3 && /Self-check vẫn sai sau 3 lần/.test(r.error ?? ""), r);
});

it("Plan C: leak (code fence) → regrade", async () => {
  const leak = goodOutput();
  leak.feedback_for_student.suggestions = ["```cpp\ncur = max(x, cur + x);\n```"];
  const r = await run(makeCtx(), opts("C"), [toolCalls(ALL_TOOLS), json(leak), json(goodOutput())]);
  ok("C: code-fence leak triggers regrade", r.attempts === 2 && r.error === null && has(r.selfCheckLog[0]!.errors, /khối code/), r.selfCheckLog);
});

it("Plan C: flagged viva rules", async () => {
  const ctx = flaggedCtx();
  const wrong = goodOutput({ plagiarism_flag: true, viva_questions: [{ ...vivaGood[0]!, target_lines: { from_line: 1, to_line: 3 } }] });
  const right = goodOutput({ plagiarism_flag: true, viva_questions: vivaGood });
  const r = await run(ctx, opts("C"), [toolCalls(ALL_TOOLS), json(wrong), json(right)]);
  const sim = JSON.parse(requests[1]!.body.messages.filter((m: any) => m.role === "tool")[2].content);
  ok("C flagged: 1.1 tool result carries flag, count, matched_lines", sim.flagged === true && sim.viva_question_count === 2 && sim.matched_lines.length === 2, sim);
  ok(
    "C flagged: wrong viva → regrade → accepted",
    r.attempts === 2 && r.error === null && has(r.selfCheckLog[0]!.errors, /cần đúng 2 câu hỏi/) && has(r.selfCheckLog[0]!.errors, /1-3 không nằm trong/),
    r.selfCheckLog,
  );
});

it("Plan C: model skips some tools", async () => {
  const r = await run(makeCtx(), opts("C"), [toolCalls(["xem_ket_qua_chay_test"]), json(goodOutput()), toolCalls(["xem_thong_so_code", "lay_bao_cao_tu_nhom_1_1"]), json(goodOutput())]);
  ok("C: missing tool calls are a violation", r.attempts === 2 && r.error === null && has(r.selfCheckLog[0]!.errors, /Chưa gọi tool xem_thong_so_code, lay_bao_cao_tu_nhom_1_1/), r.selfCheckLog);
});

it("Plan C: malformed JSON → regrade", async () => {
  const r = await run(makeCtx(), opts("C"), [toolCalls(ALL_TOOLS), completion("{ không phải json"), json(goodOutput())]);
  ok("C: malformed JSON counts as violation then recovers", r.attempts === 2 && r.error === null && has(r.selfCheckLog[0]!.errors, /không parse được JSON/), r.selfCheckLog);
});

it("Plan C: tool-round cap → tool_choice none", async () => {
  const r = await run(makeCtx(), opts("C", { maxToolRounds: 2 }), [toolCalls(ALL_TOOLS), toolCalls(ALL_TOOLS), json(goodOutput())]);
  ok("C: tool round cap forces tool_choice none", requests[2]!.body.tool_choice === "none" && r.error === null, { r, tc: requests.map((q) => q.body.tool_choice) });
});

it("Plan A: single call, no tools, plagiarism rules off", async () => {
  const r = await run(makeCtx(), opts("A"), [json(goodOutput({ plagiarism_flag: true }))]);
  const q = requests[0]!.body;
  ok("A: single call, no tools, v1 prompt", requests.length === 1 && !("tools" in q) && q.messages[0].content === SYSTEM_PROMPTS.v1 && q.messages.length === 2);
  ok("A: no test/metrics data in prompt", !q.messages[1].content.includes("Số test đạt") && !q.messages[1].content.includes("Thông số code"));
  ok("A: plagiarism rules not enforced (no 1.1 data)", r.error === null && !r.selfCheckFailed && r.attempts === 1 && r.selfCheckLog[0]!.errors.length === 0, r);
});
it("Plan A: violation recorded without regrade", async () => {
  const r = await run(makeCtx(), opts("A"), [json(goodOutput({ total_score: 10 }))]);
  ok("A: violation recorded but no regrade", requests.length === 1 && r.attempts === 1 && r.selfCheckFailed && r.output !== null && has(r.selfCheckLog[0]!.errors, /total_score = 10/), r);
});
it("Plan A: non-JSON text gives null output + error", async () => {
  const r = await run(makeCtx(), opts("A"), [completion("Điểm: 8/10, bài khá tốt")]);
  ok("A: malformed JSON → output null + error", r.output === null && /Output AI không hợp lệ/.test(r.error ?? "") && r.attempts === 1, r);
});
it("Plan A: schema-invalid JSON gives error", async () => {
  const r = await run(makeCtx(), opts("A"), [completion(JSON.stringify({ criteria: [], total: 5 }))]);
  ok("A: schema-invalid JSON → error", r.output === null && /sai schema/.test(r.error ?? ""), r.error);
});
it("Plan A: tolerates json fence wrapper", async () => {
  const r = await run(makeCtx(), opts("A"), [completion("```json\n" + JSON.stringify(goodOutput()) + "\n```")]);
  ok("A: tolerates ```json wrapper around the whole response", r.error === null && r.output !== null, r.error);
});

it("Plan B: single call with leak recorded", async () => {
  const leak = goodOutput();
  leak.feedback_for_student.suggestions = ["```cpp\nint main(){}\n```"];
  const r = await run(makeCtx(), opts("B"), [json(leak)]);
  const q = requests[0]!.body;
  ok("B: single call with v2 prompt, tests and metrics inline", requests.length === 1 && !("tools" in q) && q.messages[0].content === SYSTEM_PROMPTS.v2 && q.messages[1].content.includes("Số test đạt: 8/10") && q.messages[1].content.includes("Độ sâu lồng nhau tối đa: 3"));
  ok("B: leak recorded, selfCheckFailed, no regrade", r.attempts === 1 && r.selfCheckFailed && has(r.selfCheckLog[0]!.errors, /khối code/), r);
});

it("transport: temperature 400 retried without it", async () => {
  const r = await run(makeCtx(), opts("C"), [
    { status: 400, body: { error: { message: "Unsupported value: 'temperature' does not support 0.2 with this model." } } },
    toolCalls(ALL_TOOLS),
    json(goodOutput()),
  ]);
  ok("transport: temperature 400 → retried without it", r.error === null && "temperature" in requests[0]!.body && !("temperature" in requests[1]!.body), requests.map((q) => q.body.temperature));
  ok("transport: temperature dropped for rest of the call", !("temperature" in requests[2]!.body));
});
it("transport: 429/503 retried", async () => {
  const r = await run(makeCtx(), opts("A"), [{ status: 429, body: { error: "rate" } }, { status: 503, text: "busy" }, json(goodOutput())]);
  ok("transport: 429/503 retried with backoff", r.error === null && requests.length === 3, r);
});
it("transport: persistent 5xx", async () => {
  const r = await run(makeCtx(), opts("A"), [{ status: 500, text: "x" }, { status: 500, text: "x" }, { status: 500, text: "boom" }]);
  ok("transport: persistent 5xx → error, no throw", r.output === null && /LLM HTTP 500: boom/.test(r.error ?? "") && requests.length === 3, r.error);
});
it("transport: 401 not retried", async () => {
  const r = await run(makeCtx(), opts("A"), [{ status: 401, text: "invalid api key" }]);
  ok("transport: 401 not retried", requests.length === 1 && /HTTP 401/.test(r.error ?? ""), r.error);
});
it("transport: network error", async () => {
  const r = await run(makeCtx(), opts("A"), [{ throws: "ECONNREFUSED" }, { throws: "ECONNREFUSED" }, { throws: "ECONNREFUSED" }]);
  ok("transport: network error → error string", /Lỗi mạng.*ECONNREFUSED/.test(r.error ?? "") && r.latencyMs >= 0, r.error);
});
it("transport: json_schema fallback", async () => {
  const r = await run(makeCtx(), opts("A"), [{ status: 400, text: "response_format json_schema is not supported" }, json(goodOutput())]);
  ok("transport: json_schema unsupported → json_object fallback", r.error === null && requests[1]!.body.response_format.type === "json_object");
});
it("transport: finish_reason length", async () => {
  const r = await run(makeCtx(), opts("A"), [completion('{"criteria": [', undefined, "length")]);
  ok("transport: finish_reason length → error", /bị cắt/.test(r.error ?? ""), r.error);
});
it("guard: empty rubric", async () => {
  const r = await run(makeCtx({ rubric: [] }), opts("A"), []);
  ok("guard: empty rubric → error without calling LLM", requests.length === 0 && /Rubric trống/.test(r.error ?? ""), r.error);
});

});
