import { describe, expect, it } from "vitest";
import {
  defaultStarter,
  editableRanges,
  lockedOnly,
  mergeSubmission,
  parseTemplate,
  type FunctionSignature,
} from "@code-arena/shared";

const CPP = `struct P { long x; };
long solve(long a) {
    // @student-begin
    return 0;
    // @student-end
}
// @student-begin
// @student-end`;

describe("parseTemplate", () => {
  it("splits locked parts and regions", () => {
    const r = parseTemplate(CPP);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.regions).toEqual([["    return 0;"], []]);
    expect(r.value.locked).toHaveLength(3);
  });
  it.each([
    ["no region", "int x;", /ít nhất một vùng/],
    ["nested", "// @student-begin\n// @student-begin\n// @student-end", /lồng/],
    ["unmatched end", "// @student-end", /không có/],
    ["unclosed", "# @student-begin\npass", /Thiếu/],
  ])("rejects %s", (_n, tpl, msg) => {
    const r = parseTemplate(tpl);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(msg);
  });
});

describe("mergeSubmission", () => {
  it("accepts edits inside regions (any number of lines) and reports ranges", () => {
    const sub = CPP.replace("    return 0;", "    long b = a * 2;\n    return b;").replace(
      "// @student-begin\n// @student-end",
      "// @student-begin\nint helper() { return 1; }\n// @student-end",
    );
    const r = mergeSubmission(CPP, sub);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.code).toBe(sub);
    expect(r.value.ranges).toEqual([
      { from: 4, to: 5 },
      { from: 9, to: 9 },
    ]);
    expect(r.value.studentCode).toBe("    long b = a * 2;\n    return b;\n\nint helper() { return 1; }");
    expect(editableRanges(sub)).toEqual(r.value.ranges);
  });
  it("allows emptying a region and ignores trailing whitespace / CRLF", () => {
    const sub = CPP.replace("    return 0;\n", "").replace(/\n/g, "\r\n").replace("struct P { long x; };", "struct P { long x; };   ");
    const r = mergeSubmission(CPP, sub);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.ranges[0]).toEqual({ from: 4, to: 3 });
  });
  it("rejects changes to locked lines", () => {
    const r = mergeSubmission(CPP, CPP.replace("long x;", "long x, y;"));
    expect(r.ok).toBe(false);
  });
  it("rejects removed markers, extra markers and trailing code", () => {
    expect(mergeSubmission(CPP, CPP.replace("    // @student-end\n", "")).ok).toBe(false);
    expect(mergeSubmission(CPP, CPP.replace("    return 0;", "    // @student-end\n    // @student-begin")).ok).toBe(false);
    expect(mergeSubmission(CPP, CPP + "\nint main() {}").ok).toBe(false);
  });
});

describe("helpers", () => {
  const sig: FunctionSignature = { functionName: "solve", params: [{ name: "a", type: "long" }], returnType: "long" };
  it.each(["cpp", "python"] as const)("defaultStarter(%s) is a valid template whose region is the function body", (lang) => {
    const tpl = defaultStarter(sig, lang);
    const r = parseTemplate(tpl);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.regions).toHaveLength(1);
    expect(mergeSubmission(tpl, tpl).ok).toBe(true);
  });
  it("lockedOnly empties every region", () => {
    expect(lockedOnly(CPP)).not.toContain("return 0;");
    expect(lockedOnly(CPP)).toContain("struct P");
  });
});

describe("studentCodeOf", () => {
  it("extracts the student's regions, or the whole code without ranges", async () => {
    const { studentCodeOf } = await import("@code-arena/shared");
    const r = mergeSubmission(CPP, CPP);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(studentCodeOf(r.value.code, r.value.ranges)).toBe(r.value.studentCode);
    expect(studentCodeOf("x", null)).toBe("x");
  });
});
