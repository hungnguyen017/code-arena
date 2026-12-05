// Kiểm tra nhanh computeMetrics (không cần framework test). Chạy bằng esbuild + node, xem lệnh trong báo cáo.
import { computeMetrics } from "../src/metrics/index";
import type { CodeMetrics, Language } from "@code-arena/shared";

let pass = 0;
let fail = 0;

type Expect = Partial<Omit<CodeMetrics, "styleIssues">> & { rules?: string[]; noRules?: string[] };

function check(name: string, lang: Language, src: string, exp: Expect) {
  const m = computeMetrics(lang, src);
  const errs: string[] = [];
  for (const k of ["loc", "sloc", "commentLines", "maxNestingDepth", "functionCount", "longestFunctionLines"] as const) {
    if (exp[k] !== undefined && m[k] !== exp[k]) errs.push(`${k}: expected ${exp[k]}, got ${m[k]}`);
  }
  const rules = m.styleIssues.map((s) => s.rule);
  for (const r of exp.rules ?? []) if (!rules.includes(r)) errs.push(`missing rule ${r} (have ${rules.join(",")})`);
  for (const r of exp.noRules ?? []) if (rules.includes(r)) errs.push(`unexpected rule ${r}: ${JSON.stringify(m.styleIssues.filter((s) => s.rule === r))}`);
  if (errs.length) {
    fail++;
    console.log(`FAIL ${name}\n   ${errs.join("\n   ")}\n   got ${JSON.stringify(m)}`);
  } else {
    pass++;
    console.log(`ok   ${name}`);
  }
}

// ---------------------------------------------------------------- Python
check("py empty", "python", "", { loc: 0, sloc: 0, commentLines: 0, maxNestingDepth: 0, functionCount: 0, longestFunctionLines: 0 });

check(
  "py nested for/if/while = 3",
  "python",
  `def f(xs):
    for x in xs:
        if x:
            while x > 0:
                x -= 1
    return 1
`,
  { loc: 6, sloc: 6, maxNestingDepth: 3, functionCount: 1, longestFunctionLines: 6, noRules: ["deep_nesting"] },
);

check(
  "py strings with # and keywords are not comments",
  "python",
  `s = "# not a comment if for while"
t = '''line // with { brace
# still string
'''
u = f"{s}#x"  # real comment
`,
  { loc: 5, sloc: 5, commentLines: 1, maxNestingDepth: 0 },
);

check(
  "py docstring counts as comment",
  "python",
  `def f():
    """Doc
    more"""
    return 1  # c
`,
  { loc: 4, sloc: 2, commentLines: 3, functionCount: 1, longestFunctionLines: 4 },
);

check(
  "py single-line docstring and comment-only line",
  "python",
  `"""Module doc"""
# comment
x = 1
`,
  { loc: 3, sloc: 1, commentLines: 2 },
);

check(
  "py elif/else chain stays depth 1",
  "python",
  `if a:
    pass
elif b:
    pass
elif c:
    pass
else:
    pass
`,
  { maxNestingDepth: 1, sloc: 8 },
);

check(
  "py class with methods, async and nested def",
  "python",
  `class Foo:
    def a(self):
        return 1

    async def b(self):
        def inner():
            return 2
        return inner()

    def c(self): return 3
`,
  { functionCount: 4, longestFunctionLines: 4, maxNestingDepth: 0, noRules: ["naming_convention"] },
);

check(
  "py naming + short identifiers",
  "python",
  `class my_class:
    pass

def getValue(l, n):
    myVar = 1
    return l
`,
  { rules: ["naming_convention", "short_identifier"] },
);

check(
  "py competitive style is not flagged",
  "python",
  `n, m = map(int, input().split())
a = list(map(int, input().split()))
for i in range(n):
    x = a[i]
`,
  { noRules: ["naming_convention", "short_identifier"], maxNestingDepth: 1 },
);

check(
  "py deep nesting reported once",
  "python",
  `def f(a):
    for i in a:
        for j in a:
            for k in a:
                for l in a:
                    for m in a:
                        pass
`,
  { maxNestingDepth: 5, rules: ["deep_nesting"] },
);

check("py CRLF", "python", "def f():\r\n    return 1\r\n\r\n# c\r\n", {
  loc: 4, sloc: 2, commentLines: 1, functionCount: 1, longestFunctionLines: 2, noRules: ["trailing_whitespace"],
});

check("py style: long line, trailing ws, mixed indent", "python", `x = "${"a".repeat(110)}"\ny = 1   \nif x:\n\t  z = 1\nif y:\n    w = 1\nif y:\n\tv = 1\n`, {
  rules: ["line_too_long", "trailing_whitespace", "mixed_indentation"],
});

check(
  "py long function",
  "python",
  "def big():\n" + Array.from({ length: 65 }, (_, i) => `    v${i} = ${i}`).join("\n") + "\n",
  { functionCount: 1, longestFunctionLines: 66, rules: ["long_function"] },
);

check(
  "py try/except/with nesting",
  "python",
  `try:
    with open("f") as fh:
        for line in fh:
            pass
except Exception:
    pass
finally:
    pass
`,
  { maxNestingDepth: 3 },
);

// ---------------------------------------------------------------- C++
check("cpp empty", "cpp", "", { loc: 0, sloc: 0, commentLines: 0, functionCount: 0 });

check(
  "cpp strings/chars with { // and /* are not code or comments",
  "cpp",
  `#include <iostream>
int main() {
    const char* s = "{ // not comment /* nope";
    char c = '{';
    std::string r = R"(raw { } // text
more " stuff)";
    return 0;  // done
}
`,
  { loc: 8, sloc: 8, commentLines: 1, functionCount: 1, longestFunctionLines: 7, maxNestingDepth: 0 },
);

check(
  "cpp comments containing keywords",
  "cpp",
  `// if (x) { for (;;) {
/* while (1) {
   switch (x) {
*/
int f() {
    return 1; /* if */
}
`,
  { loc: 7, sloc: 3, commentLines: 5, maxNestingDepth: 0, functionCount: 1, longestFunctionLines: 3 },
);

check(
  "cpp nested for/if/while = 3",
  "cpp",
  `int f(int n) {
    for (int i = 0; i < n; i++) {
        if (i % 2) {
            while (n > 0) { n--; }
        }
    }
    return n;
}
`,
  { maxNestingDepth: 3, functionCount: 1, longestFunctionLines: 8, noRules: ["deep_nesting"] },
);

check(
  "cpp brace-less bodies",
  "cpp",
  `void g(int n) {
    int x = 0;
    for (int i = 0; i < n; i++) if (i & 1) x++;
}
`,
  { maxNestingDepth: 2, functionCount: 1 },
);

check(
  "cpp else-if chain stays depth 1",
  "cpp",
  `int h(int a) {
    if (a == 1) return 1;
    else if (a == 2) { return 2; }
    else if (a == 3) return 3;
    else { return 4; }
}
`,
  { maxNestingDepth: 1, functionCount: 1 },
);

check(
  "cpp classes, ctor init list, out-of-class, prototypes, lambdas",
  "cpp",
  `struct P {
    int a, b;
    P(int a_, int b_) : a{a_}, b(b_) {}
    int sum() const { return a + b; }
    void decl();
};
void P::decl() {
    auto f = [](int q) { return q + 1; };
    f(1);
}
int proto(int);
namespace ns {
template <typename T>
T twice(T v) { return v + v; }
}
int main() { return 0; }
`,
  { functionCount: 5, noRules: ["deep_nesting"] },
);

check(
  "cpp switch/do/try",
  "cpp",
  `int k(int x) {
    switch (x) {
        case 1: if (x) { x++; } break;
        default: break;
    }
    do { x--; } while (x > 0);
    try { x++; } catch (...) { x--; }
    return x;
}
`,
  { maxNestingDepth: 2, functionCount: 1 },
);

check(
  "cpp deep nesting reported once",
  "cpp",
  `void d(int n) {
    for (int a = 0; a < n; a++)
        for (int b = 0; b < n; b++)
            for (int c = 0; c < n; c++)
                for (int e = 0; e < n; e++)
                    for (int g = 0; g < n; g++) n++;
}
`,
  { maxNestingDepth: 5, rules: ["deep_nesting"] },
);

check("cpp CRLF", "cpp", "int main() {\r\n  return 0;\r\n}\r\n", {
  loc: 3, sloc: 3, functionCount: 1, longestFunctionLines: 3, noRules: ["trailing_whitespace"],
});

check(
  "cpp short identifiers and long function",
  "cpp",
  "int fn(int l) {\n    int o = 0;\n    int n = 1, i = 2;\n" + Array.from({ length: 62 }, (_, i) => `    o += ${i};`).join("\n") + "\n    return o + l;\n}\n",
  { functionCount: 1, rules: ["short_identifier", "long_function"] },
);

check(
  "cpp competitive style not flagged",
  "cpp",
  `#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, m;
    long long a = 0;
    cin >> n >> m;
    for (int i = 0; i < n; i++) a += i;
    cout << a << "\\n";
}
`,
  { noRules: ["short_identifier"], functionCount: 1, maxNestingDepth: 1 },
);

check("cpp digit separators", "cpp", "int main() { long x = 1'000'000; char c = 'a'; return 0; }\n", { functionCount: 1, sloc: 1 });

// ---------------------------------------------------------------- timing
const pyBig = Array.from({ length: 50 }, (_, i) =>
  `def func_${i}(a, b):\n    """doc"""\n    total = 0  # sum\n    for x in range(a):\n        if x % 2 == 0:\n            total += x\n        else:\n            total -= b\n    s = "text # {"\n    return total\n`,
).join("\n");
const cppBig = Array.from({ length: 40 }, (_, i) =>
  `// helper ${i}\nint func${i}(int a, int b) {\n    int total = 0;\n    for (int x = 0; x < a; x++) {\n        if (x % 2 == 0) { total += x; }\n        else if (x > b) total -= b;\n        else { total++; }\n    }\n    const char* s = "text // {";\n    return total;\n}\n`,
).join("\n");

for (const [name, lang, src] of [["py", "python", pyBig], ["cpp", "cpp", cppBig]] as const) {
  for (let i = 0; i < 50; i++) computeMetrics(lang, src); // warm-up
  const N = 300;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) computeMetrics(lang, src);
  const avg = (performance.now() - t0) / N;
  const lines = src.split("\n").length;
  const m = computeMetrics(lang, src);
  const ok = avg < 2 && m.functionCount > 0;
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? "ok  " : "FAIL"} timing ${name}: ${lines} lines, avg ${avg.toFixed(3)} ms (fn=${m.functionCount})`);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) throw new Error("metrics-check failed");
