import { gradingOutputSchema, type GradingContext, type GradingOutput } from "@code-arena/shared";

/**
 * JSON Schema (OpenAI Structured Outputs strict mode) for the grading output.
 * Strict mode: every property is required, additionalProperties: false.
 * Property order is intentional: reasoning comes before score so the model reasons before scoring,
 * and criteria comes before total_score.
 */

const obj = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const strArray = (description: string) => ({ type: "array", description, items: { type: "string" } });

export const GRADING_SCHEMA_NAME = "grading_output";

export function buildGradingJsonSchema(ctx: GradingContext): Record<string, unknown> {
  const keys = ctx.rubric.map((c) => c.key);
  return obj({
    criteria: {
      type: "array",
      description: `Một phần tử cho MỖI tiêu chí rubric, đúng thứ tự: ${keys.join(", ")}`,
      items: obj({
        key: { type: "string", enum: keys },
        reasoning: { type: "string", description: "Lý do cho điểm, dựa trên dữ liệu thực tế" },
        max_score: { type: "number", description: "Điểm tối đa của tiêu chí (đúng như rubric)" },
        score: { type: "number", description: "0 ≤ score ≤ max_score" },
      }),
    },
    total_score: { type: "number", description: "Bằng tổng score của các tiêu chí" },
    feedback_for_student: obj({
      strengths: strArray("Điểm mạnh (tiếng Việt)"),
      weaknesses: strArray("Điểm yếu (tiếng Việt)"),
      suggestions: strArray("Gợi ý cải thiện — chỉ gợi ý hướng, không đưa code lời giải"),
    }),
    plagiarism_flag: { type: "boolean" },
    viva_questions: {
      type: "array",
      items: obj({
        question: { type: "string" },
        target_lines: obj({ from_line: { type: "integer" }, to_line: { type: "integer" } }),
        expected_answer: { type: "string", description: "Đáp án mong đợi — chỉ giảng viên xem" },
      }),
    },
  });
}

export type ParseResult = { ok: true; output: GradingOutput } | { ok: false; error: string };

/** Parse model content into GradingOutput (tolerates ```json fences and stray text around the object). */
export function parseGradingOutput(content: string | null): ParseResult {
  if (!content || !content.trim()) return { ok: false, error: "model không trả nội dung" };
  let text = content.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fence?.[1]) text = fence[1];
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    try {
      if (start < 0 || end <= start) throw new Error();
      json = JSON.parse(text.slice(start, end + 1));
    } catch {
      return { ok: false, error: `không parse được JSON: ${content.slice(0, 120)}` };
    }
  }
  const r = gradingOutputSchema.safeParse(json);
  if (!r.success) {
    const issues = r.error.issues.slice(0, 6).map((i) => `${i.path.join(".") || "(gốc)"}: ${i.message}`);
    return { ok: false, error: `JSON sai schema — ${issues.join("; ")}` };
  }
  return { ok: true, output: r.data };
}
