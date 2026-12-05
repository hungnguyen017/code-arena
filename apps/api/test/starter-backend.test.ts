import { describe, expect, it } from "vitest";
import { buildReference, overlapTokens, tokenize, NGRAM } from "../src/ai/leak";
import { AppError } from "../src/lib/errors";
import { normalizeStarterCode } from "../src/mappers/assignments";
import { computeMetrics, computeStudentMetrics } from "../src/metrics/index";
import { applyStarter } from "../src/services/submissions";

const TEMPLATE = [
  "#include <vector>",
  "long solve(std::vector<long> xs) {",
  "    // @student-begin",
  "    return 0;",
  "    // @student-end",
  "}",
].join("\n");

describe("applyStarter", () => {
  it("passes code through without a template", () => {
    expect(applyStarter({}, "cpp", "x")).toEqual({ sourceCode: "x", editableRanges: null });
    expect(applyStarter(null, "cpp", "x")).toEqual({ sourceCode: "x", editableRanges: null });
    expect(applyStarter({ python: "# @student-begin\n# @student-end" }, "cpp", "x").editableRanges).toBeNull();
  });

  it("merges and returns the student's ranges", () => {
    const sub = TEMPLATE.replace("    return 0;", "    long s = 0;\n    return s;");
    const r = applyStarter({ cpp: TEMPLATE }, "cpp", sub);
    expect(r.editableRanges).toEqual([{ from: 4, to: 5 }]);
    expect(r.sourceCode).toBe(sub);
  });

  it("rejects changed locked code with invalid_starter_regions", () => {
    try {
      applyStarter({ cpp: TEMPLATE }, "cpp", TEMPLATE.replace("#include <vector>", "#include <map>"));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).status).toBe(400);
      expect((e as AppError).code).toBe("invalid_starter_regions");
      expect(typeof (e as AppError).extra.message).toBe("string");
    }
  });
});

describe("normalizeStarterCode", () => {
  it("keeps only allowed languages and normalizes CRLF", () => {
    expect(normalizeStarterCode({ cpp: "a\r\nb", python: "p" }, ["cpp"])).toEqual({ cpp: "a\nb" });
    expect(normalizeStarterCode(undefined, ["cpp"])).toEqual({});
  });
});

describe("computeStudentMetrics", () => {
  const file = [
    "#include <vector>", // 1 (locked)
    "long solve(int n) {", // 2
    "    // @student-begin", // 3
    "    long s = 0;   ", // 4 trailing whitespace
    "    for (int i = 0; i < n; i++) s += i;", // 5
    "    // @student-end", // 6
    "    return s;    ", // 7 locked, trailing whitespace: must not be reported
    "}", // 8
  ].join("\n");

  it("counts only student lines and reports real line numbers", () => {
    const m = computeStudentMetrics("cpp", file, [{ from: 4, to: 5 }]);
    expect(m.loc).toBe(2);
    expect(m.styleIssues.map((s) => [s.line, s.rule])).toEqual([[4, "trailing_whitespace"]]);
  });

  it("matches computeMetrics without ranges and sums over several regions", () => {
    expect(computeStudentMetrics("cpp", file, null)).toEqual(computeMetrics("cpp", file));
    const m = computeStudentMetrics("cpp", file, [{ from: 4, to: 4 }, { from: 7, to: 7 }, { from: 9, to: 8 }]);
    expect(m.loc).toBe(2);
    expect(m.styleIssues.map((s) => s.line)).toEqual([4, 7]);
  });
});

describe("leak reference excludes teacher starter lines", () => {
  const starter = "struct Point { long x; long y; long z; };\nlong f(Point p) {\n    // @student-begin\n    // @student-end\n}";
  const ref = "struct Point { long x; long y; long z; };\nlong f(Point p) {\n    return p.x * p.y + p.z;\n}";
  it("does not flag quoting locked code", () => {
    const withStarter = buildReference(ref, "cpp", starter);
    const without = buildReference(ref, "cpp");
    const quote = "struct Point { long x; long y; long z; }; long f(Point p) {";
    expect(overlapTokens(quote, without!.grams)).toBeGreaterThanOrEqual(NGRAM);
    expect(overlapTokens(quote, withStarter!.grams)).toBe(0);
    expect(tokenize(ref).length).toBeGreaterThan(NGRAM);
  });
});
