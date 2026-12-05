import type { GradingContext, GradingOutput } from "@code-arena/shared";
import {
  FENCE_RE,
  buildReference,
  feedbackOverlapThreshold,
  longestCodeRun,
  looksLikeInlineCode,
  overlapTokens,
  vivaOverlapThreshold,
} from "./leak";
import { codeLineCount } from "./prompts";

export type SelfCheckOptions = {
  /**
   * Check plagiarism_flag and viva_questions against Group 1.1 data. Defaults to true.
   * Plans A/B do not give the AI Group 1.1 data, so the harness disables this rule group.
   */
  plagiarism?: boolean;
};

const EPS = 0.01;
const fmt = (n: number) => String(Math.round(n * 1000) / 1000);
const CODE_RUN_FEEDBACK = 3;
const CODE_RUN_VIVA = 6;

/**
 * Self-check error codes (machine-readable, used for experiment statistics):
 * rubric = criteria/scores violate the rubric, sum = total-score arithmetic, leak = code/solution leak,
 * feedback = empty feedback, plagiarism = wrong plagiarism_flag, viva = wrong viva questions,
 * schema = output is not valid JSON/schema, tools = required tools not all called (plan C).
 */
export type SelfCheckCode = "rubric" | "sum" | "leak" | "feedback" | "plagiarism" | "viva" | "schema" | "tools";
export type SelfCheckIssue = { code: SelfCheckCode; message: string };

/**
 * Self-check (spec section 3.4). Returns the list of errors (empty = valid).
 * Error messages are in Vietnamese because they are sent back to the AI when requesting a regrade.
 */
export function checkGradingOutput(ctx: GradingContext, output: GradingOutput, opts: SelfCheckOptions = {}): string[] {
  return checkGradingOutputDetailed(ctx, output, opts).map((e) => e.message);
}

/** Like checkGradingOutput but with an error code for each violation. */
export function checkGradingOutputDetailed(
  ctx: GradingContext,
  output: GradingOutput,
  opts: SelfCheckOptions = {},
): SelfCheckIssue[] {
  const issues: SelfCheckIssue[] = [];
  let code: SelfCheckCode = "rubric";
  const errors = { push: (message: string) => issues.push({ code, message }) };
  const rubric = new Map(ctx.rubric.map((c) => [c.key, c]));

  // ---- 1. Criteria match the rubric
  const seen = new Set<string>();
  for (const c of output.criteria) {
    if (seen.has(c.key)) errors.push(`Tiêu chí "${c.key}" bị lặp lại; mỗi tiêu chí chỉ xuất hiện một lần.`);
    seen.add(c.key);
    const r = rubric.get(c.key);
    if (!r) {
      errors.push(`Tiêu chí "${c.key}" không có trong rubric (chỉ dùng: ${[...rubric.keys()].join(", ")}).`);
      continue;
    }
    if (!Number.isFinite(c.score) || c.score < 0) errors.push(`Điểm tiêu chí "${c.key}" = ${c.score} không hợp lệ (phải ≥ 0).`);
    if (Math.abs(c.max_score - r.maxPoints) > 1e-6)
      errors.push(`max_score của "${c.key}" phải bằng ${fmt(r.maxPoints)} theo rubric (đang là ${fmt(c.max_score)}).`);
    if (c.score > r.maxPoints + 1e-9)
      errors.push(`Điểm tiêu chí "${c.key}" = ${fmt(c.score)} vượt điểm tối đa ${fmt(r.maxPoints)}.`);
    if (!c.reasoning.trim()) errors.push(`Tiêu chí "${c.key}" thiếu reasoning (lý do cho điểm).`);
  }
  for (const k of rubric.keys()) if (!seen.has(k)) errors.push(`Thiếu tiêu chí "${k}" trong criteria.`);

  // ---- 2. Arithmetic: total score
  code = "sum";
  const sum = output.criteria.reduce((s, c) => s + (Number.isFinite(c.score) ? c.score : 0), 0);
  const maxTotal = ctx.rubric.reduce((s, c) => s + c.maxPoints, 0);
  if (Math.abs(sum - output.total_score) > EPS)
    errors.push(`total_score = ${fmt(output.total_score)} không bằng tổng điểm các tiêu chí = ${fmt(sum)}.`);
  if (output.total_score > maxTotal + EPS) errors.push(`total_score = ${fmt(output.total_score)} vượt tổng điểm tối đa ${fmt(maxTotal)}.`);
  if (output.total_score < 0) errors.push(`total_score = ${fmt(output.total_score)} âm.`);

  // ---- 3. Prevent solution leaks in student-visible parts (feedback + reasoning)
  code = "leak";
  const ref = buildReference(ctx.assignment.referenceSolution, ctx.assignment.language, ctx.assignment.starterCode);
  const fb = output.feedback_for_student;
  const studentVisible: [string, string][] = [
    ...fb.strengths.map((s, i): [string, string] => [`feedback_for_student.strengths[${i}]`, s]),
    ...fb.weaknesses.map((s, i): [string, string] => [`feedback_for_student.weaknesses[${i}]`, s]),
    ...fb.suggestions.map((s, i): [string, string] => [`feedback_for_student.suggestions[${i}]`, s]),
    ...output.criteria.map((c): [string, string] => [`criteria[${c.key}].reasoning`, c.reasoning]),
  ];
  for (const [where, text] of studentVisible) {
    if (FENCE_RE.test(text)) errors.push(`${where} chứa khối code (\`\`\`). Không đưa code vào nhận xét; chỉ mô tả hướng sửa bằng lời.`);
    else if (longestCodeRun(text) >= CODE_RUN_FEEDBACK)
      errors.push(`${where} chứa ${longestCodeRun(text)} dòng code liên tiếp. Không viết code lời giải; chỉ mô tả bằng lời.`);
    else if (looksLikeInlineCode(text)) errors.push(`${where} chứa đoạn code viết liền. Không viết code lời giải; chỉ mô tả bằng lời.`);
  }
  if (ref) {
    const allFeedback = studentVisible.map(([, t]) => t).join("\n");
    const ov = overlapTokens(allFeedback, ref.grams);
    if (ov >= feedbackOverlapThreshold(ref))
      errors.push(`Nhận xét/lý do trùng ${ov} token với lời giải mẫu của giảng viên — đây là lộ lời giải. Viết lại bằng lời, không chép code.`);
  }
  const feedbackItems = fb.strengths.length + fb.weaknesses.length + fb.suggestions.length;
  code = "feedback";
  if (feedbackItems === 0) errors.push("feedback_for_student trống; cần ít nhất một nhận xét cho sinh viên.");

  // expected_answer is teacher-only: code lines may be quoted, but it must not contain the whole solution.
  code = "leak";
  output.viva_questions.forEach((q, i) => {
    if (longestCodeRun(q.expected_answer) >= CODE_RUN_VIVA)
      errors.push(`viva_questions[${i}].expected_answer chứa đoạn code dài (${longestCodeRun(q.expected_answer)} dòng); chỉ trích dòng cần thiết và giải thích bằng lời.`);
    if (ref) {
      const ov = overlapTokens(q.expected_answer, ref.grams);
      if (ov >= vivaOverlapThreshold(ref)) errors.push(`viva_questions[${i}].expected_answer chứa gần như toàn bộ lời giải mẫu (${ov} token trùng).`);
    }
  });

  // ---- 4. Plagiarism & viva (Group 1.1 data)
  if (opts.plagiarism !== false) {
    code = "plagiarism";
    if (output.plagiarism_flag !== ctx.flagged)
      errors.push(`plagiarism_flag phải là ${ctx.flagged} theo báo cáo Nhóm 1.1 (đang là ${output.plagiarism_flag}).`);
    const lineCount = codeLineCount(ctx.submission.sourceCode);
    const ranges = ctx.similarity?.matched_lines ?? [];
    const student = ctx.submission.editableRanges?.filter((r) => r.to >= r.from);
    code = "viva";
    if (ctx.flagged) {
      if (output.viva_questions.length !== ctx.vivaQuestionCount)
        errors.push(`Bài bị gắn cờ: cần đúng ${ctx.vivaQuestionCount} câu hỏi vấn đáp (đang có ${output.viva_questions.length}).`);
      output.viva_questions.forEach((q, i) => {
        const { from_line: a, to_line: b } = q.target_lines;
        if (!q.question.trim()) errors.push(`viva_questions[${i}].question trống.`);
        if (!q.expected_answer.trim()) errors.push(`viva_questions[${i}].expected_answer trống; cần đáp án mong đợi cho giảng viên.`);
        if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a || b > lineCount) {
          errors.push(`viva_questions[${i}].target_lines ${a}-${b} không hợp lệ (cần 1 ≤ from_line ≤ to_line ≤ ${lineCount}).`);
        } else if (!ranges.length && student?.length && !student.some((r) => r.from <= a && b <= r.to)) {
          errors.push(
            `viva_questions[${i}].target_lines ${a}-${b} nằm ngoài code sinh viên tự viết (${student.map((r) => `${r.from}-${r.to}`).join(", ")}); phần còn lại là khung code của giáo viên.`,
          );
        } else if (ranges.length && !ranges.some((r) => r.from_line <= a && b <= r.to_line)) {
          errors.push(
            `viva_questions[${i}].target_lines ${a}-${b} không nằm trong đoạn nghi vấn nào (matched_lines: ${ranges.map((r) => `${r.from_line}-${r.to_line}`).join(", ")}).`,
          );
        }
      });
    } else if (output.viva_questions.length > 0) {
      errors.push(`Bài không bị gắn cờ: viva_questions phải rỗng (đang có ${output.viva_questions.length}).`);
    }
  }

  return issues;
}
