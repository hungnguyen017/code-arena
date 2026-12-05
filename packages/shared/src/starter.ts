import type { Language } from "./common";
import { templateFor, type FunctionSignature } from "./signature";

/**
 * Teacher starter code with editable regions.
 *
 * The teacher writes the whole file for a language and marks the parts students may edit with marker lines
 * (a comment containing only the marker, any indentation):
 *
 *     struct Point { long x, y; };            <- locked
 *     long solve(vector<long> xs) {           <- locked
 *         // @student-begin                    <- locked (marker)
 *         return 0;                            <- editable (default content)
 *         // @student-end                      <- locked (marker)
 *     }                                        <- locked
 *
 * Python uses `# @student-begin` / `# @student-end`. Regions cannot be nested; there is at least one.
 * Everything outside the regions (marker lines included) is locked: the editor blocks edits there and the API rejects a
 * submission whose locked parts differ from the template, so the code that runs is always the teacher's code plus
 * the student's regions. The function from the signature is still what the driver calls.
 */

export const STUDENT_BEGIN = "@student-begin";
export const STUDENT_END = "@student-end";

const MARKER_RE = /^\s*(?:\/\/|#)\s*@student-(begin|end)\s*$/;

/** Max number of editable regions in one template. */
export const MAX_REGIONS = 20;

/** 1-based inclusive line range; `from > to` means an empty region (no lines yet). */
export type LineRange = { from: number; to: number };

/**
 * Parsed template: `locked[i]` are the locked lines before region i (locked has regions + 1 entries; marker lines belong
 * to the locked parts), `regions[i]` the default lines of region i.
 */
export type ParsedTemplate = { locked: string[][]; regions: string[][] };

export type TemplateResult<T> = { ok: true; value: T } | { ok: false; error: string };

const splitLines = (s: string) => s.replace(/\r\n?/g, "\n").split("\n");

function markerOf(line: string): "begin" | "end" | null {
  const m = MARKER_RE.exec(line);
  return m ? (m[1] as "begin" | "end") : null;
}

/** Parses and validates a starter template. */
export function parseTemplate(template: string): TemplateResult<ParsedTemplate> {
  const lines = splitLines(template);
  const locked: string[][] = [[]];
  const regions: string[][] = [];
  let inRegion = false;
  for (const [i, line] of lines.entries()) {
    const marker = markerOf(line);
    if (marker === "begin") {
      if (inRegion) return { ok: false, error: `Dòng ${i + 1}: ${STUDENT_BEGIN} lồng trong một vùng khác` };
      locked[locked.length - 1]!.push(line);
      regions.push([]);
      inRegion = true;
    } else if (marker === "end") {
      if (!inRegion) return { ok: false, error: `Dòng ${i + 1}: ${STUDENT_END} không có ${STUDENT_BEGIN} tương ứng` };
      locked.push([line]);
      inRegion = false;
    } else if (inRegion) {
      regions[regions.length - 1]!.push(line);
    } else {
      locked[locked.length - 1]!.push(line);
    }
  }
  if (inRegion) return { ok: false, error: `Thiếu ${STUDENT_END} cho vùng cuối` };
  if (!regions.length) return { ok: false, error: `Khung code cần ít nhất một vùng ${STUDENT_BEGIN} … ${STUDENT_END}` };
  if (regions.length > MAX_REGIONS) return { ok: false, error: `Tối đa ${MAX_REGIONS} vùng được sửa` };
  return { ok: true, value: { locked, regions } };
}

/** Builds the full code from a parsed template and region contents; also returns each region's line range. */
export function assemble(parsed: ParsedTemplate, regions: string[][]): { code: string; ranges: LineRange[] } {
  const out: string[] = [];
  const ranges: LineRange[] = [];
  parsed.locked.forEach((chunk, i) => {
    out.push(...chunk);
    const region = regions[i];
    if (i < parsed.regions.length && region) {
      ranges.push({ from: out.length + 1, to: out.length + region.length });
      out.push(...region);
    }
  });
  return { code: out.join("\n"), ranges };
}

/** Line ranges of the editable regions in `code` (located by marker lines), or null if the markers don't line up. */
export function editableRanges(code: string): LineRange[] | null {
  const ranges: LineRange[] = [];
  let begin = 0;
  for (const [i, line] of splitLines(code).entries()) {
    const marker = markerOf(line);
    if (marker === "begin") {
      if (begin) return null;
      begin = i + 1;
    } else if (marker === "end") {
      if (!begin) return null;
      ranges.push({ from: begin + 1, to: i });
      begin = 0;
    }
  }
  return begin ? null : ranges;
}

const sameLines = (a: string[], b: string[]) => a.length === b.length && a.every((l, i) => l.trimEnd() === b[i]!.trimEnd());

export type MergeResult = { code: string; ranges: LineRange[]; studentCode: string };

/**
 * Checks a submitted full file against the template and rebuilds it from the template's locked parts + the submitted
 * regions. Fails if markers are missing/moved or any locked line was changed.
 * `studentCode` = only the student's regions, joined (for code metrics).
 */
export function mergeSubmission(template: string, submitted: string): TemplateResult<MergeResult> {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return parsed;
  const sub = splitLines(submitted);
  const { locked } = parsed.value;
  const regions: string[][] = [];
  let pos = 0;
  for (const [i, chunk] of locked.entries()) {
    // Locked chunk i must appear verbatim at `pos`.
    if (!sameLines(sub.slice(pos, pos + chunk.length), chunk)) {
      return { ok: false, error: "Phần code bị khoá của giáo viên đã bị thay đổi. Hãy tải lại khung code." };
    }
    pos += chunk.length;
    if (i === locked.length - 1) break;
    // Region i runs until the next end marker.
    const end = sub.findIndex((l, j) => j >= pos && markerOf(l) === "end");
    if (end < 0) return { ok: false, error: `Thiếu dòng ${STUDENT_END}. Hãy tải lại khung code.` };
    const region = sub.slice(pos, end);
    if (region.some((l) => markerOf(l))) return { ok: false, error: "Không được thêm dòng đánh dấu vùng trong bài làm." };
    regions.push(region);
    pos = end;
  }
  if (pos !== sub.length) return { ok: false, error: "Có code thừa sau phần khung của giáo viên." };
  const { code, ranges } = assemble(parsed.value, regions);
  return { ok: true, value: { code, ranges, studentCode: regions.map((r) => r.join("\n")).join("\n\n") } };
}

/** Same template with every region emptied (sent to Group 1.1 as template_code so the teacher's code is not counted as copying). */
export function lockedOnly(template: string): string {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return template;
  return assemble(parsed.value, parsed.value.regions.map(() => [])).code;
}

/** Suggested starter for a signature: templateFor() with the function body marked as the editable region. */
export function defaultStarter(sig: FunctionSignature, language: Language): string {
  const comment = language === "python" ? "#" : "//";
  const lines = splitLines(templateFor(sig, language));
  const bodyStart = lines.findIndex((l) => (language === "python" ? /^def\s/.test(l) : /\)\s*\{\s*$/.test(l))) + 1;
  const bodyEnd = language === "python" ? lines.length - (lines[lines.length - 1] === "" ? 1 : 0) : lines.lastIndexOf("}");
  return [
    ...lines.slice(0, bodyStart),
    `    ${comment} ${STUDENT_BEGIN}`,
    ...lines.slice(bodyStart, bodyEnd),
    `    ${comment} ${STUDENT_END}`,
    ...lines.slice(bodyEnd),
  ].join("\n");
}

/** Starter templates per language (only the languages the teacher customised). */
export type StarterCode = Partial<Record<Language, string>>;

/** Code students start from: the teacher's template if any, otherwise the generated one (whole file editable). */
export function starterFor(sig: FunctionSignature, language: Language, starter: StarterCode | null | undefined): string {
  return starter?.[language] ?? templateFor(sig, language);
}

/** Only the student's lines of `code` (regions joined by a blank line); the whole code when `ranges` is null. */
export function studentCodeOf(code: string, ranges: LineRange[] | null | undefined): string {
  if (!ranges) return code;
  const lines = splitLines(code);
  return ranges.map((r) => lines.slice(r.from - 1, r.to).join("\n")).join("\n\n");
}
