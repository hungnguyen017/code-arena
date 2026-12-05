/**
 * Migrate assignment DEMO01 ("Sum of two numbers", Python) from stdin/stdout style to "write a function" style:
 * signature `solve(a: long, b: long) -> long`, test "1 2" → `[1,2]`, expected "3" → `3`.
 * Old submissions are kept as-is (history). Safe to re-run (if a signature already exists, only the statement + languages are updated).
 *
 *   npx esbuild apps/api/scripts/migrate-demo01.ts --bundle --platform=node --format=esm \
 *     --outfile=/tmp/migrate-demo01.mjs --log-level=warning && \
 *   DATABASE_URL=postgres://codearena:codearena@localhost:5433/codearena node /tmp/migrate-demo01.mjs
 */
import { normalizeTestCase, type FunctionSignature } from "@code-arena/shared";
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

// The statement only describes the problem + constraints (no code); examples are shown from the sample tests, starter code = templateFor(signature, student's chosen language). (The statement text is student-facing content, left in Vietnamese.)
const STATEMENT = `Cho hai số nguyên a và b. Hãy tính tổng a + b.

### Ràng buộc
- a, b là số nguyên.
- |a|, |b| ≤ 10^9.
`;

const LANGUAGES = ["python", "cpp"];

const REFERENCE = "def solve(a, b):\n    return a + b\n";

try {
  const [a] = await sql<{ id: string; signature: unknown }[]>`select id, signature from assignments where code = 'DEMO01'`;
  if (!a) throw new Error("assignment DEMO01 not found");
  if (a.signature) {
    // Already in function style: only update the statement + languages (tests / submissions untouched, no regrading).
    await sql`update assignments set statement_md = ${STATEMENT}, languages = ${LANGUAGES}::language[] where id = ${a.id}`;
    console.log(`DEMO01 (${a.id}): updated statement (no code) + languages = ${LANGUAGES.join(", ")}`);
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
          languages = ${LANGUAGES}::language[],
          reference_solution = ${REFERENCE}
        where id = ${a.id}`;
      for (const r of rows) await tx`update test_cases set input = ${r.input}, expected_output = ${r.expected} where id = ${r.id}`;
    });
    console.log(`DEMO01 (${a.id}) migrated to function style; ${rows.length} tests:`);
    for (const r of rows) console.log(`  ${r.input} → ${r.expected}`);
  }
} finally {
  await sql.end();
}
