/**
 * Chuyển bài DEMO01 ("Tổng hai số", Python) từ kiểu stdin/stdout sang kiểu "viết hàm":
 * chữ ký `solve(a: long, b: long) -> long`, test "1 2" → `[1,2]`, expected "3" → `3`.
 * Bài nộp cũ giữ nguyên (lịch sử). Chạy lại nhiều lần an toàn (bỏ qua nếu đã có signature).
 *
 *   npx esbuild apps/api/scripts/migrate-demo01.ts --bundle --platform=node --format=esm \
 *     --outfile=/tmp/migrate-demo01.mjs --log-level=warning && \
 *   DATABASE_URL=postgres://codearena:codearena@localhost:5433/codearena node /tmp/migrate-demo01.mjs
 */
import { normalizeTestCase, templateFor, type FunctionSignature } from "@code-arena/shared";
import postgres from "postgres";

const url = process.env.DATABASE_URL ?? "postgres://codearena:codearena@localhost:5433/codearena";
const sql = postgres(url, { max: 1 });

const SIGNATURE: FunctionSignature = {
  functionName: "solve",
  params: [
    { name: "a", type: "long" },
    { name: "b", type: "long" },
  ],
  returnType: "long",
};

const STATEMENT = `Viết hàm \`solve(a, b)\` trả về a + b.

\`\`\`python
def solve(a: int, b: int) -> int
\`\`\`

### Ràng buộc
- a, b là số nguyên, |a|, |b| ≤ 10^9.

### Ví dụ
| Lời gọi | Trả về |
|---|---|
| \`solve(1, 2)\` | \`3\` |
| \`solve(-5, 5)\` | \`0\` |

Chỉ viết hàm (không đọc input, không in kết quả) — hệ thống tự gọi hàm với từng test.
`;

const REFERENCE = "def solve(a, b):\n    return a + b\n";

try {
  const [a] = await sql<{ id: string; signature: unknown }[]>`select id, signature from assignments where code = 'DEMO01'`;
  if (!a) throw new Error("không tìm thấy bài DEMO01");
  if (a.signature) {
    console.log("DEMO01 đã có signature — bỏ qua");
  } else {
    const tests = await sql<{ id: string; input: string; expected_output: string }[]>`
      select id, input, expected_output from test_cases where assignment_id = ${a.id} order by ord`;
    const rows = tests.map((t) => {
      const args = t.input.trim().split(/\s+/).map(Number);
      const n = normalizeTestCase(SIGNATURE, JSON.stringify(args), t.expected_output.trim());
      if (!n.ok) throw new Error(`test ${t.id}: ${n.error}`);
      return { id: t.id, input: n.input, expected: n.expectedOutput };
    });
    await sql.begin(async (tx) => {
      await tx`update assignments set
          signature = ${tx.json(SIGNATURE)},
          statement_md = ${STATEMENT},
          template_code = ${templateFor(SIGNATURE, "python")},
          reference_solution = ${REFERENCE}
        where id = ${a.id}`;
      for (const r of rows) await tx`update test_cases set input = ${r.input}, expected_output = ${r.expected} where id = ${r.id}`;
    });
    console.log(`DEMO01 (${a.id}) đã chuyển sang kiểu viết hàm; ${rows.length} test:`);
    for (const r of rows) console.log(`  ${r.input} → ${r.expected}`);
  }
} finally {
  await sql.end();
}
