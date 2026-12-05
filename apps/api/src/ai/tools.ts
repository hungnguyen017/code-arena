import type { GradingContext } from "@code-arena/shared";
import type { ToolSpec } from "./llm";
import { codeLineCount } from "./prompts";

/**
 * 3 tools for plan C (spec section 3.3). No parameters: data comes from GradingContext,
 * executed locally in the harness, so the model must "read" real data before concluding.
 */

export const TOOL_NAMES = ["xem_ket_qua_chay_test", "xem_thong_so_code", "lay_bao_cao_tu_nhom_1_1"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

const noParams = { type: "object", properties: {}, required: [], additionalProperties: false };

export const TOOL_SPECS: ToolSpec[] = [
  {
    type: "function",
    function: {
      name: "xem_ket_qua_chay_test",
      description:
        "Kết quả chạy bài nộp trong sandbox: số test đạt / tổng, lỗi biên dịch, verdict từng test (AC/WA/TLE/MLE/RE/CE), thời gian, bộ nhớ.",
      parameters: noParams,
    },
  },
  {
    type: "function",
    function: {
      name: "xem_thong_so_code",
      description:
        "Thông số phân tích tĩnh của mã nguồn: số dòng, số dòng code/comment, độ sâu lồng nhau tối đa, số hàm, hàm dài nhất, danh sách lỗi style (theo dòng).",
      parameters: noParams,
    },
  },
  {
    type: "function",
    function: {
      name: "lay_bao_cao_tu_nhom_1_1",
      description:
        "Báo cáo kiểm tra đạo văn từ Nhóm 1.1: % tương đồng, mức rủi ro, các đoạn dòng nghi vấn (matched_lines), giải thích; kèm quyết định gắn cờ và số câu hỏi vấn đáp cần sinh.",
      parameters: noParams,
    },
  },
];

function testsResult(ctx: GradingContext) {
  const t = ctx.tests;
  const verdictCounts: Record<string, number> = {};
  for (const r of t.runs) verdictCounts[r.verdict] = (verdictCounts[r.verdict] ?? 0) + 1;
  const times = t.runs.map((r) => r.timeMs).filter((x): x is number => x !== null);
  const mems = t.runs.map((r) => r.memoryKb).filter((x): x is number => x !== null);
  return {
    passed: t.passed,
    total: t.total,
    pass_rate: t.total > 0 ? Math.round((t.passed / t.total) * 1000) / 1000 : 0,
    compile_error: t.compileError,
    verdict_counts: verdictCounts,
    max_time_ms: times.length ? Math.max(...times) : null,
    max_memory_kb: mems.length ? Math.max(...mems) : null,
    runs: t.runs.map((r) => ({
      test: r.ord,
      sample: r.isSample,
      verdict: r.verdict,
      time_ms: r.timeMs,
      memory_kb: r.memoryKb,
    })),
  };
}

function metricsResult(ctx: GradingContext) {
  const m = ctx.metrics;
  if (!m) return { available: false, line_count: codeLineCount(ctx.submission.sourceCode) };
  return {
    available: true,
    line_count: codeLineCount(ctx.submission.sourceCode),
    loc: m.loc,
    sloc: m.sloc,
    comment_lines: m.commentLines,
    max_nesting_depth: m.maxNestingDepth,
    function_count: m.functionCount,
    longest_function_lines: m.longestFunctionLines,
    style_issue_count: m.styleIssues.length,
    style_issues: m.styleIssues.slice(0, 30).map((s) => ({ line: s.line, rule: s.rule, message: s.message })),
  };
}

function similarityResult(ctx: GradingContext) {
  const s = ctx.similarity;
  const instruction = ctx.flagged
    ? `Bài bị GẮN CỜ nghi đạo văn: đặt plagiarism_flag = true và sinh đúng ${ctx.vivaQuestionCount} câu hỏi vấn đáp, mỗi câu có target_lines nằm trọn trong một khoảng matched_lines.`
    : "Bài KHÔNG bị gắn cờ: đặt plagiarism_flag = false và viva_questions = [].";
  if (!s) return { available: false, flagged: ctx.flagged, viva_question_count: ctx.flagged ? ctx.vivaQuestionCount : 0, instruction };
  return {
    available: true,
    flagged: ctx.flagged,
    viva_question_count: ctx.flagged ? ctx.vivaQuestionCount : 0,
    max_similarity: s.max_similarity,
    risk_level: s.risk_level,
    matched_lines: s.matched_lines,
    ai_explanation: s.ai_explanation,
    instruction,
  };
}

export function executeTool(ctx: GradingContext, name: string): string {
  switch (name) {
    case "xem_ket_qua_chay_test":
      return JSON.stringify(testsResult(ctx));
    case "xem_thong_so_code":
      return JSON.stringify(metricsResult(ctx));
    case "lay_bao_cao_tu_nhom_1_1":
      return JSON.stringify(similarityResult(ctx));
    default:
      return JSON.stringify({ error: `tool không tồn tại: ${name}`, available_tools: TOOL_NAMES });
  }
}
