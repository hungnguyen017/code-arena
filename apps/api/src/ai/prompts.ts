import { signatureLine, type GradingContext, type GradingPlan, type PromptVersion } from "@code-arena/shared";
import v1 from "./prompts/v1.md";
import v2 from "./prompts/v2.md";
import v3 from "./prompts/v3.md";

/** System prompt per version (all 3 kept for experiment comparison). */
export const SYSTEM_PROMPTS: Record<PromptVersion, string> = { v1, v2, v3 };

export function codeLines(src: string): string[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export const codeLineCount = (src: string) => codeLines(src).length;

/** Line numbering: " 9| ...", "12| ..." so viva questions can point to lines. */
export function numberLines(src: string): string {
  const lines = codeLines(src);
  const w = String(lines.length).length;
  return lines.map((l, i) => `${String(i + 1).padStart(w)}| ${l}`).join("\n");
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);
const LANG = { cpp: "C++", python: "Python" } as const;

/**
 * Rubric block with a stable format (llm-stub.mjs parses this line):
 *   - [key] Tên — tối đa X điểm: mô tả
 *     (optional next line) "  Mức điểm tham khảo: 1 = ...; 3 = ..." — guidance only
 */
export function renderRubric(ctx: GradingContext): string {
  const total = ctx.rubric.reduce((s, c) => s + c.maxPoints, 0);
  const rows = ctx.rubric.map((c) => {
    const levels = [...(c.levels ?? [])].sort((a, b) => a.points - b.points);
    const base = `- [${c.key}] ${c.name} — tối đa ${fmt(c.maxPoints)} điểm: ${c.description.trim() || "(không có mô tả)"}`;
    return levels.length
      ? `${base}\n  Mức điểm tham khảo: ${levels.map((l) => `${fmt(l.points)} = ${l.description.trim()}`).join("; ")}`
      : base;
  });
  return `# Rubric (tổng ${fmt(total)} điểm)\n${rows.join("\n")}`;
}

/** Test results block (plan B). The line "Số test đạt: p/t" is parsed by llm-stub.mjs. */
export function renderTests(ctx: GradingContext): string {
  const t = ctx.tests;
  const out = [`# Kết quả chạy test (sandbox)`, `Số test đạt: ${t.passed}/${t.total}`];
  if (t.compileError) out.push(`Lỗi biên dịch:\n${t.compileError.slice(0, 1500)}`);
  if (t.runs.length) {
    out.push("| Test | Mẫu | Verdict | Thời gian (ms) | Bộ nhớ (KB) |", "|---|---|---|---|---|");
    for (const r of t.runs) out.push(`| ${r.ord} | ${r.isSample ? "có" : ""} | ${r.verdict} | ${r.timeMs ?? "-"} | ${r.memoryKb ?? "-"} |`);
  }
  return out.join("\n");
}

/** Code metrics block (plan B). */
export function renderMetrics(ctx: GradingContext): string {
  const m = ctx.metrics;
  if (!m) return "# Thông số code (phân tích tĩnh)\n(không có dữ liệu)";
  const out = [
    "# Thông số code (phân tích tĩnh)",
    `- Số dòng: ${m.loc} (code: ${m.sloc}, comment: ${m.commentLines})`,
    `- Độ sâu lồng nhau tối đa: ${m.maxNestingDepth}`,
    `- Số hàm: ${m.functionCount}; hàm dài nhất: ${m.longestFunctionLines} dòng`,
    `- Lỗi style: ${m.styleIssues.length}`,
  ];
  for (const s of m.styleIssues.slice(0, 20)) out.push(`  - dòng ${s.line} [${s.rule}] ${s.message}`);
  return out.join("\n");
}

function renderEditableRanges(ctx: GradingContext): string {
  const ranges = ctx.submission.editableRanges?.filter((r) => r.to >= r.from);
  if (!ctx.submission.editableRanges) return "";
  const list = ranges?.length ? ranges.map((r) => (r.from === r.to ? `${r.from}` : `${r.from}–${r.to}`)).join(", ") : "(không có dòng nào)";
  return [
    "# Phần sinh viên tự viết",
    `Bài làm bắt đầu từ khung code của giáo viên. Sinh viên CHỈ viết các dòng: ${list}. Mọi dòng còn lại là khung code do giáo viên cung cấp: KHÔNG chấm, KHÔNG khen/chê, KHÔNG tính vào công sức của sinh viên.`,
    "Các câu hỏi vấn đáp (viva_questions) phải có target_lines nằm trọn trong các dòng của sinh viên, trừ khi báo cáo Nhóm 1.1 chỉ ra đoạn nghi vấn khác (khi đó theo matched_lines).",
    "Thông số code (nếu có) chỉ tính trên phần sinh viên viết; số dòng trong style_issues là số dòng thật trong file.",
  ].join("\n");
}

function renderOutputFormat(ctx: GradingContext): string {
  return [
    "# Định dạng kết quả",
    "Trả về DUY NHẤT một object JSON với các trường:",
    `- criteria: mỗi tiêu chí rubric đúng một phần tử, theo thứ tự ${ctx.rubric.map((c) => c.key).join(", ")}; mỗi phần tử gồm key, reasoning, max_score, score.`,
    "- total_score: tổng điểm.",
    "- feedback_for_student: { strengths: [...], weaknesses: [...], suggestions: [...] } (tiếng Việt).",
    "- plagiarism_flag: boolean.",
    "- viva_questions: [{ question, target_lines: { from_line, to_line }, expected_answer }].",
  ].join("\n");
}

const NO_PLAGIARISM_DATA = "(Phương án này không có dữ liệu kiểm tra đạo văn: đặt plagiarism_flag = false và viva_questions = [].)";

/**
 * "Write a function" assignments: students only write a function, no stdin/stdout; the AI must not deduct points for missing main/input.
 */
function renderSignature(ctx: GradingContext): string {
  const sig = ctx.assignment.signature;
  if (!sig) return "";
  return (
    `\nSinh viên viết hàm \`${signatureLine(sig, ctx.assignment.language)}\`; hệ thống tự gọi hàm với từng test ` +
    "và so sánh giá trị trả về (không cần hàm main, không đọc input / in kết quả)."
  );
}

export function buildUserMessage(ctx: GradingContext, plan: GradingPlan): string {
  const a = ctx.assignment;
  const parts = [
    `# Đề bài: ${a.code} — ${a.title}\nNgôn ngữ: ${LANG[a.language]}${renderSignature(ctx)}\n\n${a.statementMd.trim()}`,
    renderRubric(ctx),
    `# Bài làm của sinh viên (đã đánh số dòng)\n<student_code>\n${numberLines(ctx.submission.sourceCode)}\n</student_code>`,
  ];
  const own = renderEditableRanges(ctx);
  if (own) parts.push(own);
  if (plan === "B") parts.push(renderTests(ctx), renderMetrics(ctx));
  if (plan === "C") {
    parts.push(
      "# Dữ liệu cần tra cứu\nKết quả chạy test, thông số code và báo cáo đạo văn của Nhóm 1.1 KHÔNG có trong tin nhắn này. Hãy gọi cả 3 tool `xem_ket_qua_chay_test`, `xem_thong_so_code`, `lay_bao_cao_tu_nhom_1_1` trước khi chấm.",
    );
  }
  parts.push(renderOutputFormat(ctx));
  if (plan !== "C") parts.push(NO_PLAGIARISM_DATA);
  return parts.join("\n\n");
}

export function buildRetryMessage(errors: string[]): string {
  return [
    "Bộ kiểm tra tự động (self-check) phát hiện kết quả chấm của bạn vi phạm các quy tắc sau:",
    ...errors.map((e, i) => `${i + 1}. ${e}`),
    "",
    "Hãy xem lại dữ liệu (có thể gọi lại tool nếu cần), sửa TẤT CẢ các lỗi trên và trả lại TOÀN BỘ object JSON kết quả chấm theo đúng schema. Không đưa lời giải hay đoạn code hoàn chỉnh vào nhận xét.",
  ].join("\n");
}
