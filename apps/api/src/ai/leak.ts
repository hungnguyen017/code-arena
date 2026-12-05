/**
 * Heuristic phát hiện "lộ lời giải" trong văn bản AI trả về.
 * - fenced code (``` hoặc ~~~)
 * - nhiều dòng liên tiếp trông giống code
 * - đoạn code viết liền trên một dòng (nhiều ; { })
 * - trùng dài với lời giải mẫu (n-gram token đã chuẩn hoá)
 */

export const FENCE_RE = /```|~~~/;

const CODE_START =
  /^(#\s*include\b|#\s*define\b|using\s+namespace\b|import\s+\w|from\s+[\w.]+\s+import\b|def\s+\w+\s*\(|class\s+\w+|for\s*\(|for\s+\w+(\s*,\s*\w+)*\s+in\s+.+:$|while\s*\(|while\s+.+:$|if\s*\(|if\s+.+:$|elif\b|else\s*[:{]|else$|try\s*:|except\b.*:$|return\b|(const\s+)?(unsigned\s+)?(int|long|double|float|char|bool|void|auto|string|size_t)\s+[\w*&]+\s*[=;(,[]|(std::)?(vector|map|set|pair)\s*<|std::|cin\s*>>|cout\s*<<|(print|printf|scanf|input)\s*\(|[\w.[\]]+\s*([+\-*/%]?=)\s*[^=\s].*|[\w.]+\s*\(.*\)\s*;?$)/;

/** Một dòng trông giống code. */
export function isCodeLike(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^[{}]+;?$/.test(t)) return true;
  if (/[;{}]$/.test(t) && /[=();[\]]/.test(t)) return true;
  return CODE_START.test(t);
}

/** Số dòng code-like liên tiếp dài nhất. */
export function longestCodeRun(text: string): number {
  let best = 0;
  let cur = 0;
  for (const line of text.split(/\r?\n/)) {
    cur = isCodeLike(line) ? cur + 1 : 0;
    if (cur > best) best = cur;
  }
  return best;
}

/** Code viết liền một dòng: ≥ 6 ký tự ; { } và có = hoặc (. */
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

/** Số token của `text` nằm trong một n-gram cũng xuất hiện trong lời giải mẫu. */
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

export function buildReference(src: string | null, language: "cpp" | "python"): Reference | null {
  if (!src || !src.trim()) return null;
  const tokens = tokenize(stripComments(src, language));
  if (tokens.length < NGRAM) return null;
  return { grams: ngramSet(tokens), tokenCount: tokens.length };
}

/** Ngưỡng cho nhận xét SV: trùng ≥ 16 token (≈ 2 câu lệnh), hoặc ≥ 60% lời giải nếu lời giải rất ngắn. */
export const feedbackOverlapThreshold = (ref: Reference) => Math.min(16, Math.max(NGRAM, Math.ceil(ref.tokenCount * 0.6)));

/** Ngưỡng cho expected_answer (chỉ GV xem, được trích code): chỉ chặn khi gần như cả lời giải (≥ 50% và ≥ 24 token). */
export const vivaOverlapThreshold = (ref: Reference) => Math.max(24, Math.ceil(ref.tokenCount * 0.5));
