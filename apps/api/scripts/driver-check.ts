/**
 * Checks the "write a function" grading driver by running it for REAL with python3 / clang++ (or g++) on this machine.
 * Compares the driver stdout with serializeValue from the shared package.
 *
 *   npx esbuild apps/api/scripts/driver-check.ts --bundle --platform=node --format=esm \
 *     --outfile=/tmp/driver-check.mjs --log-level=warning && node /tmp/driver-check.mjs
 *
 * Environment variables: CXX (default clang++ if available, otherwise g++), PYTHON (default python3).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  normalizeTestCase,
  serializeValue,
  templateFor,
  type FunctionSignature,
  type ValueType,
} from "@code-arena/shared";
import { applyDriverVerdicts, driverPrecheck, explainCompileError, wrapWithDriver } from "../src/sandbox/driver";
import type { Language, RunTestsResult, Verdict } from "../src/sandbox/types";

const PY = process.env.PYTHON ?? "python3";
const CXX = process.env.CXX ?? (spawnSync("clang++", ["--version"]).status === 0 ? "clang++" : "g++");
const dir = mkdtempSync(join(tmpdir(), "driver-check-"));
// bits/stdc++.h is not available with clang on macOS, so use a shim.
mkdirSync(join(dir, "inc/bits"), { recursive: true });
writeFileSync(
  join(dir, "inc/bits/stdc++.h"),
  ["algorithm", "cmath", "cstdio", "cstring", "iostream", "map", "set", "sstream", "string", "unordered_map", "vector", "numeric"]
    .map((h) => `#include <${h}>`)
    .join("\n"),
);

let fail = 0;
let pass = 0;
const ok = (cond: boolean, name: string, extra?: unknown) => {
  if (cond) pass++;
  else fail++;
  if (!cond || process.env.VERBOSE) console.log(`${cond ? "PASS" : "FAIL"} ${name}${cond ? "" : "\n     " + JSON.stringify(extra)}`);
};

// ---------- Sandbox simulation (run-tests, "trim" checker) ----------
const compiled = new Map<string, { bin?: string; error?: string }>();

function compileCpp(code: string) {
  const h = createHash("sha1").update(code).digest("hex").slice(0, 16);
  let c = compiled.get(h);
  if (!c) {
    const src = join(dir, `${h}.cpp`);
    const bin = join(dir, h);
    writeFileSync(src, code);
    const r = spawnSync(CXX, ["-std=gnu++17", "-O1", "-w", "-I", join(dir, "inc"), "-o", bin, src], { encoding: "utf8" });
    c = r.status === 0 ? { bin } : { error: r.stderr };
    compiled.set(h, c);
  }
  return c;
}

type Run = { stdout: string; stderr: string; status: number | null };

function exec(language: Language, code: string, stdin: string): Run | { compileError: string } {
  if (language === "cpp") {
    const c = compileCpp(code);
    if (c.error !== undefined) return { compileError: c.error };
    const r = spawnSync(c.bin!, [], { input: stdin, encoding: "utf8", timeout: 5000 });
    return { stdout: r.stdout, stderr: r.stderr, status: r.status };
  }
  const f = join(dir, `${createHash("sha1").update(code).digest("hex").slice(0, 16)}.py`);
  writeFileSync(f, code);
  const r = spawnSync(PY, [f], { input: stdin, encoding: "utf8", timeout: 5000 });
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}

/** Runs like runFunctionTests: precheck → wrap → "sandbox" → applyDriverVerdicts. */
function judge(language: Language, sig: FunctionSignature, src: string, tests: { input: string; expected: string }[]): RunTestsResult {
  const pre = driverPrecheck(language, sig, src);
  if (pre) return { compileError: pre, tests: tests.map((_, i) => ({ testId: String(i), verdict: "CE", timeMs: null, memoryKb: null, stdout: "", stderr: "" })) };
  const { code } = wrapWithDriver(language, sig, src);
  let compileError: string | null = null;
  const results = tests.map((t, i) => {
    const r = exec(language, code, t.input);
    if ("compileError" in r) {
      compileError = r.compileError;
      return { testId: String(i), verdict: "CE" as Verdict, timeMs: null, memoryKb: null, stdout: "", stderr: "" };
    }
    const verdict: Verdict = r.status !== 0 ? "RE" : r.stdout.trim() === t.expected.trim() ? "AC" : "WA";
    return { testId: String(i), verdict, timeMs: null, memoryKb: null, stdout: r.stdout, stderr: r.stderr };
  });
  const res = applyDriverVerdicts({ compileError, tests: results });
  return { ...res, compileError: explainCompileError(language, sig, res.compileError) };
}

const sig = (functionName: string, params: [string, ValueType][], returnType: ValueType): FunctionSignature => ({
  functionName,
  params: params.map(([name, type]) => ({ name, type })),
  returnType,
});

/** Test case from JS values → canonical (via normalizeTestCase like the backend). */
function tc(s: FunctionSignature, args: unknown[], expected: unknown) {
  const n = normalizeTestCase(s, JSON.stringify(args), JSON.stringify(expected));
  if (!n.ok) throw new Error(`bad test ${JSON.stringify(args)}: ${n.error}`);
  return { input: n.input, expected: n.expectedOutput };
}

function expectAC(name: string, language: Language, s: FunctionSignature, src: string, tests: { input: string; expected: string }[]) {
  const r = judge(language, s, src, tests);
  r.tests.forEach((t, i) =>
    ok(t.verdict === "AC", `[${language}] ${name} #${i + 1}`, {
      verdict: t.verdict,
      input: tests[i]!.input,
      expected: tests[i]!.expected,
      stdout: t.stdout,
      stderr: t.stderr.slice(0, 800),
      compileError: r.compileError?.slice(0, 1500),
    }),
  );
  return r;
}

// ---------- 1. Every ValueType as parameter and return type (echo) ----------
const SAMPLES: Record<ValueType, unknown[]> = {
  int: [0, -5, 2147483647, -2147483648],
  long: [0, 9e15, -9e15, 9007199254740991, -9007199254740991],
  double: [0, 2.5, -0.25, 1e-7, -0.0000004, 3, 123456.789, -1e15],
  bool: [true, false],
  string: [
    "",
    "abc",
    'quote " and \\ backslash',
    "line1\nline2\ttab\rcr",
    "\u0001\u001f\u007f\b\f",
    "Tiếng Việt có dấu: ắ ằ ẳ ẵ ặ đ",
    "emoji 😀👍🏽 and 中文",
    "/slash </script>   ",
    "[1, 2] {\"x\": 1}",
  ],
  "int[]": [[], [1, -2, 3], [2147483647, -2147483648]],
  "long[]": [[], [9e15, -9e15, 0]],
  "double[]": [[], [1.5, -0.25, 0, 1e-7]],
  "bool[]": [[], [true, false, true]],
  "string[]": [[], ["a", 'b"c', "", "ư\n😀"]],
  "int[][]": [[], [[]], [[1, 2], [], [-3]]],
};

for (const [type, values] of Object.entries(SAMPLES) as [ValueType, unknown[]][]) {
  const s = sig("echo", [["x", type]], type);
  const tests = values.map((v) => tc(s, [v], v));
  expectAC(`echo ${type}`, "python", s, "def echo(x):\n    return x\n", tests);
  const T = cppTypeName(type);
  for (const [label, param] of [
    ["by value", `${T} x`],
    ["const&", `const ${T}& x`],
    ["&", `${T}& x`],
  ]) {
    expectAC(`echo ${type} (${label})`, "cpp", s, `#include <bits/stdc++.h>\nusing namespace std;\n\n${T} echo(${param}) {\n    return x;\n}\n`, tests);
  }
}

function cppTypeName(t: ValueType): string {
  const m: Record<string, string> = { int: "int", long: "long long", double: "double", bool: "bool", string: "string" };
  return t.endsWith("[]") ? `vector<${cppTypeName(t.slice(0, -2) as ValueType)}>` : m[t]!;
}

// ---------- 2. Returned double format (same as JS toFixed(6)) ----------
{
  const DOUBLES = [
    2.5, -0, 0, 1e-7, -1e-7, -1e-9, 0.0078125, -0.0078125, 1.0000005, 2.0000015, 0.1 + 0.2, 1 / 3, -2 / 3, 123456.789,
    999999.9999995, 9.9999995, 0.0000005, 0.0000015, 1e15 + 0.3, 1e20, 123456789012345680000, 1e21, -2.5e22, 1.5e300,
    Number.MAX_VALUE, Number.MIN_VALUE, 4.35, 1.005, 2.675,
  ];
  const lit = (x: number) => (Object.is(x, -0) ? "-0.0" : String(x).includes("e") || String(x).includes(".") ? String(x) : `${x}.0`);
  const s = sig("pick", [["k", "int"]], "double");
  const tests = DOUBLES.map((x, k) => ({ input: `[${k}]`, expected: serializeValue("double", x) }));
  expectAC("double formatting", "python", s, `T = [${DOUBLES.map(lit).join(", ")}]\n\ndef pick(k):\n    return T[k]\n`, tests);
  expectAC(
    "double formatting",
    "cpp",
    s,
    `#include <vector>\nstd::vector<double> T = {${DOUBLES.map(lit).join(", ")}};\ndouble pick(int k) { return T[k]; }\n`,
    tests,
  );
  // returned double[] and double parameter accepting integers
  const s2 = sig("halves", [["a", "int[]"], ["d", "double"]], "double[]");
  const t2 = [tc(s2, [[1, 2, -3], 2], [0.5, 1, -1.5]), tc(s2, [[], 1], [])];
  expectAC("double[] return", "python", s2, "def halves(a, d):\n    return [x / d for x in a]\n", t2);
  expectAC("double[] return", "cpp", s2, "#include <vector>\nstd::vector<double> halves(std::vector<int> a, double d) {\n  std::vector<double> r;\n  for (int x : a) r.push_back(x / d);\n  return r;\n}\n", t2);
}

// ---------- 3. Strings computed inside the function (control characters, lone surrogates in Python) ----------
{
  const s = sig("mk", [["k", "int"]], "string");
  const STR = ["\u0000\u0001\u001e", "a\\b\"c", "\t\n", "Đ😀"];
  const tests = STR.map((x, k) => ({ input: `[${k}]`, expected: serializeValue("string", x) }));
  expectAC("computed strings", "python", s, `T = ${JSON.stringify(STR)}\ndef mk(k):\n    return T[k]\n`, tests);
  expectAC("computed strings", "cpp", s, `#include <string>\nstd::string mk(int k) {\n  const char* T[] = {"\\x00\\x01\\x1e", "a\\\\b\\"c", "\\t\\n", "Đ😀"};\n  return k == 0 ? std::string(T[0], 3) : std::string(T[k]);\n}\n`, tests);
  expectAC("lone surrogate", "python", s, `def mk(k):\n    return "x\\ud800y"\n`, [{ input: "[0]", expected: serializeValue("string", "x\ud800y") }]);
}

// ---------- 4. Multiple parameters, modified reference parameters ----------
{
  const s = sig("twoSum", [["nums", "int[]"], ["target", "int"]], "int[]");
  const tests = [tc(s, [[2, 7, 11, 15], 9], [0, 1]), tc(s, [[3, 2, 4], 6], [1, 2])];
  expectAC("twoSum", "python", s, "from typing import List\n\ndef twoSum(nums: List[int], target: int) -> List[int]:\n    seen = {}\n    for i, x in enumerate(nums):\n        if target - x in seen:\n            return (seen[target - x], i)\n        seen[x] = i\n", tests);
  expectAC("twoSum (vector<int>& + sort copy)", "cpp", s, "#include <bits/stdc++.h>\nusing namespace std;\nvector<int> twoSum(vector<int>& nums, int target) {\n  unordered_map<int,int> m;\n  for (int i = 0; i < (int)nums.size(); i++) {\n    if (m.count(target - nums[i])) return {m[target - nums[i]], i};\n    m[nums[i]] = i;\n  }\n  nums.clear();\n  return {};\n}\n", tests);
  const s0 = sig("answer", [], "long");
  expectAC("no params", "python", s0, "def answer():\n    return 42\n", [tc(s0, [], 42)]);
  expectAC("no params", "cpp", s0, "long long answer() { return 42; }\n", [tc(s0, [], 42)]);
  const sm = sig("transpose", [["m", "int[][]"], ["flag", "bool"], ["names", "string[]"]], "int[][]");
  const tm = [tc(sm, [[[1, 2, 3], [4, 5, 6]], true, ["x"]], [[1, 4], [2, 5], [3, 6]])];
  expectAC("matrix", "python", sm, "def transpose(m, flag, names):\n    return [list(r) for r in zip(*m)]\n", tm);
  expectAC("matrix", "cpp", sm, "#include <bits/stdc++.h>\nusing namespace std;\nvector<vector<int>> transpose(const vector<vector<int>>& m, bool flag, vector<string> names) {\n  vector<vector<int>> r(m[0].size(), vector<int>(m.size()));\n  for (size_t i = 0; i < m.size(); i++) for (size_t j = 0; j < m[0].size(); j++) r[j][i] = m[i][j];\n  return r;\n}\n", tm);
  const sb = sig("flags", [["a", "bool[]"]], "bool[]");
  expectAC("vector<bool> by const&", "cpp", sb, "#include <vector>\nstd::vector<bool> flags(const std::vector<bool>& a) { std::vector<bool> r(a); r.flip(); return r; }\n", [tc(sb, [[true, false]], [false, true])]);
  expectAC("#define int long long", "cpp", sig("solve", [["a", "long"], ["b", "long"]], "long"), "#include <bits/stdc++.h>\nusing namespace std;\n#define int long long\nint solve(int a, int b) { return a + b; }\n", [tc(sig("solve", [["a", "long"], ["b", "long"]], "long"), [9e15, 1], 9e15 + 1)]);
}

// ---------- 5. Stdout isolation ----------
const SUM = sig("solve", [["a", "long"], ["b", "long"]], "long");
const SUM_TESTS = [tc(SUM, [1, 2], 3), tc(SUM, [-9e15, 9e15], 0)];
expectAC("print top-level + inside", "python", SUM, `import sys\nprint("loading")\nsys.stdout.write("raw\\n")\n\ndef solve(a, b):\n    print("debug", a, b)\n    return a + b\n\nprint(solve(1, 1))\n`, SUM_TESTS);
expectAC("stdin read at top-level does not steal test", "python", SUM, `import sys\ndata = sys.stdin.read()\n\ndef solve(a, b):\n    return a + b\n`, SUM_TESTS);
expectAC("__main__ guard with input() not executed", "python", SUM, `def solve(a, b):\n    return a + b\n\nif __name__ == "__main__":\n    a, b = map(int, input().split())\n    print(solve(a, b))\n`, SUM_TESTS);
expectAC("class Solution fallback", "python", SUM, `class Solution:\n    def solve(self, a, b):\n        return a + b\n`, SUM_TESTS);
expectAC("cout/printf/puts inside function", "cpp", SUM, `#include <bits/stdc++.h>\nusing namespace std;\nlong long solve(long long a, long long b) {\n    ios::sync_with_stdio(false);\n    cout << "debug " << a << endl;\n    printf("printf %lld\\n", b);\n    puts("puts");\n    cout << "no newline";\n    return a + b;\n}\n`, SUM_TESTS);
expectAC("no using namespace std", "cpp", sig("rev", [["s", "string"]], "string"), "#include <string>\n#include <algorithm>\nstd::string rev(std::string s) { std::reverse(s.begin(), s.end()); return s; }\n", [tc(sig("rev", [["s", "string"]], "string"), ["abc"], "cba")]);
for (const lang of ["python", "cpp"] as const) {
  const body = lang === "python" ? "    return a + b\n" : "    return a + b;\n";
  const filled = templateFor(SUM, lang).replace(lang === "python" ? "    # Viết code ở đây\n    pass\n" : "    // Viết code ở đây\n", body);
  expectAC("templateFor filled in", lang, SUM, filled, SUM_TESTS);
}

// ---------- 6. Errors: missing function, wrong parameter count, main, wrong type, runtime, syntax ----------
function expectVerdict(name: string, language: Language, s: FunctionSignature, src: string, tests: { input: string; expected: string }[], verdict: Verdict, re?: RegExp) {
  const r = judge(language, s, src, tests);
  const t = r.tests[0]!;
  const text = verdict === "CE" ? (r.compileError ?? "") : t.stderr;
  ok(r.tests.every((x) => x.verdict === verdict) && (!re || re.test(text)) && !text.includes("__CODE_ARENA_CE__"), `[${language}] ${name} → ${verdict}`, {
    verdicts: r.tests.map((x) => x.verdict),
    text: text.slice(0, 1200),
    stdout: t.stdout,
  });
  if (process.env.VERBOSE) console.log(`     ${text.split("\n").slice(0, 8).join("\n     ")}`);
}

expectVerdict("missing function", "python", SUM, "def tong(a, b):\n    return a + b\n", SUM_TESTS, "CE", /Không tìm thấy hàm `solve` — hãy giữ đúng tên hàm trong code khung/);
expectVerdict("wrong arity", "python", SUM, "def solve(a):\n    return a\n", SUM_TESTS, "CE", /phải nhận đúng 2 tham số: solve\(a, b\)/);
expectVerdict("syntax error (line 3)", "python", SUM, "def solve(a, b):\n    x = 1\n    return a +\n", SUM_TESTS, "CE", /File "solution\.py", line 3[\s\S]*SyntaxError/);
expectVerdict("indentation error (line 2)", "python", SUM, "def solve(a, b):\nreturn a + b\n", SUM_TESTS, "CE", /line 2[\s\S]*IndentationError/);
expectVerdict("runtime error line 4", "python", SUM, "def helper(x):\n    return x\ndef solve(a, b):\n    return helper(a) // 0\n", SUM_TESTS, "RE", /^Traceback[^\n]*\n  File "solution\.py", line 4, in solve\n    return helper\(a\) \/\/ 0[\s\S]*ZeroDivisionError/);
expectVerdict("top-level error line 2", "python", SUM, "x = 1\ny = undefined_name\ndef solve(a, b):\n    return a + b\n", SUM_TESTS, "RE", /File "solution\.py", line 2, in <module>[\s\S]*NameError/);
expectVerdict("top-level input() → EOF (RE, not stealing input)", "python", SUM, "n = int(input())\ndef solve(a, b):\n    return a + b\n", SUM_TESTS, "RE", /line 1[\s\S]*EOFError/);
expectVerdict("returns str for long", "python", SUM, "def solve(a, b):\n    return str(a + b)\n", SUM_TESTS, "WA", /Hàm `solve` trả về kiểu str, cần int/);
expectVerdict("returns None", "python", SUM, "def solve(a, b):\n    pass\n", SUM_TESTS, "WA", /trả về None \(thiếu return\?\), cần int/);
expectVerdict("returns bool for long", "python", SUM, "def solve(a, b):\n    return True\n", SUM_TESTS, "WA", /kiểu bool, cần int/);
expectVerdict("returns float for long", "python", SUM, "def solve(a, b):\n    return float(a + b)\n", SUM_TESTS, "WA", /kiểu float, cần int/);
expectVerdict("wrong element type", "python", sig("f", [["n", "int"]], "int[]"), "def f(n):\n    return [1, 'x']\n", [tc(sig("f", [["n", "int"]], "int[]"), [1], [1, 2])], "WA", /Phần tử \[1\] .* có kiểu str, cần int/);
expectVerdict("wrong answer", "python", SUM, "def solve(a, b):\n    return a - b\n", SUM_TESTS.slice(0, 1), "WA");
expectVerdict("own main", "cpp", SUM, "#include <bits/stdc++.h>\nusing namespace std;\nlong long solve(long long a, long long b) { return a + b; }\nint main() { cout << solve(1, 2); }\n", SUM_TESTS, "CE", /Không viết hàm main — hệ thống tự gọi hàm `solve`/);
expectAC("'main(' only in comment/string", "cpp", SUM, `// do not write main()\nconst char* s = "main(";\nlong long solve(long long a, long long b) { return a + b; }\n`, SUM_TESTS);
expectVerdict("missing function", "cpp", SUM, "#include <bits/stdc++.h>\nlong long tong(long long a, long long b) { return a + b; }\n", SUM_TESTS, "CE", /solve/);
expectVerdict("wrong param count", "cpp", SUM, "long long solve(long long a) { return a; }\n", SUM_TESTS, "CE", /^Hàm `solve` không khớp chữ ký hệ thống gọi: long long solve\(long long a, long long b\)[\s\S]*Code Arena/);
expectVerdict("student compile error line 3", "cpp", SUM, "#include <bits/stdc++.h>\nlong long solve(long long a, long long b) {\n    return a + b\n}\n", SUM_TESTS, "CE", /:3:\d+: error/);
expectVerdict("runtime error (abort)", "cpp", SUM, "#include <cstdlib>\nlong long solve(long long a, long long b) { std::abort(); }\n", SUM_TESTS, "RE");
expectVerdict("wrong answer", "cpp", SUM, "long long solve(long long a, long long b) { return a - b; }\n", SUM_TESTS.slice(0, 1), "WA");

console.log(`\n${pass} passed, ${fail} failed (python: ${PY}, c++: ${CXX})`);
process.exit(fail ? 1 : 0);
