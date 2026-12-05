import { STUDENT_BEGIN, STUDENT_END, assemble, editableRanges, mergeSubmission, parseTemplate, type LineRange } from "@code-arena/shared";

/** Same marker syntax as packages/shared/src/starter.ts. */
const MARKER_RE = /^\s*(?:\/\/|#)\s*@student-(begin|end)\s*$/;
const splitLines = (s: string) => s.replace(/\r\n?/g, "\n").split("\n");

export const hasMarkers = (code: string) => splitLines(code).some((l) => MARKER_RE.test(l));

/**
 * Structure of a code with editable regions: the editable line ranges and a key made of every locked line (markers
 * included). Two values with the same key differ only inside their regions. null when the markers don't line up.
 */
export type RegionLayout = { ranges: LineRange[]; lockedKey: string; lineCount: number };

export function regionLayout(code: string): RegionLayout | null {
  const ranges = editableRanges(code);
  if (!ranges || !ranges.length) return null;
  const lines = splitLines(code);
  const editable = new Array<boolean>(lines.length + 1).fill(false);
  for (const r of ranges) for (let i = r.from; i <= r.to; i++) editable[i] = true;
  const locked = lines.filter((_, i) => !editable[i + 1]);
  return { ranges, lockedKey: locked.join("\n"), lineCount: lines.length };
}

/** Inserts one empty line into every empty region so the student has somewhere to type. */
export function ensureNonEmptyRegions(code: string): string {
  const lines = splitLines(code);
  const out: string[] = [];
  lines.forEach((line, i) => {
    out.push(line);
    if (MARKER_RE.exec(line)?.[1] === "begin" &&MARKER_RE.exec(lines[i + 1] ?? "")?.[1] === "end") out.push("");
  });
  return out.join("\n");
}

/** Line ranges of locked lines (complement of `ranges` in 1..lineCount), as consecutive blocks. */
export function lockedBlocks(ranges: LineRange[], lineCount: number): LineRange[] {
  const out: LineRange[] = [];
  let next = 1;
  for (const r of ranges) {
    if (r.from - 1 >= next) out.push({ from: next, to: r.from - 1 });
    next = Math.max(next, r.to + 1);
  }
  if (next <= lineCount) out.push({ from: next, to: lineCount });
  return out;
}

export type FitResult = { ok: true; code: string; wrapped: boolean } | { ok: false; error: string };

/**
 * Fits an uploaded/drafted full file into the teacher's template: accepted as is if its locked parts match; otherwise,
 * if the template has exactly one region and the file has no marker lines, the whole file becomes that region.
 */
export function fitIntoTemplate(template: string, code: string): FitResult {
  const merged = mergeSubmission(template, code);
  if (merged.ok) return { ok: true, code: merged.value.code, wrapped: false };
  const parsed = parseTemplate(template);
  if (parsed.ok && parsed.value.regions.length === 1 && !hasMarkers(code)) {
    const lines = splitLines(code.replace(/\n+$/, ""));
    return { ok: true, code: assemble(parsed.value, [lines]).code, wrapped: true };
  }
  return {
    ok: false,
    error: `${merged.error} (File phải giữ nguyên code của giáo viên, chỉ sửa giữa các dòng ${STUDENT_BEGIN} … ${STUDENT_END}.)`,
  };
}
