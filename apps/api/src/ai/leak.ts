/**
 * Heuristic detecting "solution leaks" in AI-returned text.
 * - fenced code (``` or ~~~)
 * - many consecutive code-like lines
 * - code crammed onto a single line (many ; { })
 * - long overlap with the reference solution (normalized token n-grams)
 */

import { parseTemplate } from "@code-arena/shared";

export const FENCE_RE = /```|~~~/;

const CODE_START =
  /^(#\s*include\b|#\s*define\b|using\s+namespace\b|import\s+\w|from\s+[\w.]+\s+import\b|def\s+\w+\s*\(|class\s+\w+|for\s*\(|for\s+\w+(\s*,\s*\w+)*\s+in\s+.+:$|while\s*\(|while\s+.+:$|if\s*\(|if\s+.+:$|elif\b|else\s*[:{]|else$|try\s*:|except\b.*:$|return\b|(const\s+)?(unsigned\s+)?(int|long|double|float|char|bool|void|auto|string|size_t)\s+[\w*&]+\s*[=;(,[]|(std::)?(vector|map|set|pair)\s*<|std::|cin\s*>>|cout\s*<<|(print|printf|scanf|input)\s*\(|[\w.[\]]+\s*([+\-*/%]?=)\s*[^=\s].*|[\w.]+\s*\(.*\)\s*;?$)/;

/** A line that looks like code. */
export function isCodeLike(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^[{}]+;?$/.test(t)) return true;
  if (/[;{}]$/.test(t) && /[=();[\]]/.test(t)) return true;
  return CODE_START.test(t);
}

/** Length of the longest run of consecutive code-like lines. */
export function longestCodeRun(text: string): number {
  let best = 0;
  let cur = 0;
  for (const line of text.split(/\r?\n/)) {
    cur = isCodeLike(line) ? cur + 1 : 0;
    if (cur > best) best = cur;
  }
  return best;
}

/** Single-line code: at least 6 of the characters ; { } and contains = or ( */
export function looksLikeInlineCode(text: string): boolean {
  const n = (text.match(/[;{}]/g) ?? []).length;
  return n >= 6 && /[=(]/.test(text);
}

export function stripComments(src: string, language: "cpp" | "python"): string {
  if (language === "python") return src.replace(/#.*$/gm, "");
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, "");
}

const TOKEN_RE = /[\p{L}_][\p{L}\p{N}_]*|\d+(?:\.\d+)?|==|!=|<=|>=|&&|\|\||<<|>>|\+\+|--|\+=|-=|\*=|\/=|[^\s\p{L}\p{N}_]/gu;

export function tokenize(s: string): string[] {
  return s.match(TOKEN_RE) ?? [];
}

export const NGRAM = 8;

export function ngramSet(tokens: string[], n = NGRAM): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i + n <= tokens.length; i++) set.add(tokens.slice(i, i + n).join("\u0001"));
  return set;
}

/** Number of tokens of `text` that lie in an n-gram also present in the reference solution. */
export function overlapTokens(text: string, refGrams: Set<string>, n = NGRAM): number {
  const t = tokenize(text);
  if (t.length < n || refGrams.size === 0) return 0;
  const covered = new Uint8Array(t.length);
  for (let i = 0; i + n <= t.length; i++) {
    if (refGrams.has(t.slice(i, i + n).join("\u0001"))) covered.fill(1, i, i + n);
  }
  let c = 0;
  for (const x of covered) c += x;
  return c;
}

export type Reference = { grams: Set<string>; tokenCount: number };

/** Drops lines of `src` that also appear in the locked (teacher) part of the starter template, so quoting teacher code is not a leak. */
export function withoutStarterLines(src: string, starterCode: string | null | undefined): string {
  if (!starterCode) return src;
  const parsed = parseTemplate(starterCode);
  if (!parsed.ok) return src;
  const locked = new Set(parsed.value.locked.flat().map((l) => l.trim()).filter(Boolean));
  return src.split(/\r?\n/).filter((l) => !locked.has(l.trim())).join("\n");
}

export function buildReference(src: string | null, language: "cpp" | "python", starterCode?: string | null): Reference | null {
  if (!src || !src.trim()) return null;
  const tokens = tokenize(stripComments(withoutStarterLines(src, starterCode), language));
  if (tokens.length < NGRAM) return null;
  return { grams: ngramSet(tokens), tokenCount: tokens.length };
}

/** Threshold for student feedback: overlap of at least 16 tokens (about 2 statements), or at least 60% of the solution if it is very short. */
export const feedbackOverlapThreshold = (ref: Reference) => Math.min(16, Math.max(NGRAM, Math.ceil(ref.tokenCount * 0.6)));

/** Threshold for expected_answer (teacher-only, code excerpts allowed): block only when it is nearly the whole solution (at least 50% and 24 tokens). */
export const vivaOverlapThreshold = (ref: Reference) => Math.max(24, Math.ceil(ref.tokenCount * 0.5));
