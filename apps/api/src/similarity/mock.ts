/**
 * Source-code matching algorithm for the Group 1.1 Mock (pure TS, no dependencies, runs in Workers).
 *
 * Parameters:
 *  - K = 5: k-grams over the normalized token stream (identifier -> ID, number/string -> LIT).
 *  - Drop k-grams that appear in template_code.
 *  - With >= 3 submissions: drop k-grams appearing in > 50% of submissions (and >= 3) — shared assignment "boilerplate",
 *    not evidence of copying. (2 copying submissions out of 3 are kept since df = 2.)
 *  - Similarity of A against B = |gram(A) ∩ gram(B)| / |gram(A)| (containment), multiplied by a confidence factor
 *    min(1, |gram(A)| / MIN_GRAMS) so very short programs (a+b) do not score 100%.
 *  - risk: >= 80 high, >= 50 medium, otherwise low.
 */
import type { MatchedLines, RiskLevel, SimilarityResult, SimilarityScanRequest } from "@code-arena/shared";

export const K = 5;
export const MIN_GRAMS = 20;
const MAX_RANGES = 5;

export type Token = { t: string; line: number };

const CPP_KEYWORDS = new Set(
  `alignas alignof and auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern false float for friend goto if inline int long namespace new noexcept not nullptr operator or private protected public register return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while
  cin cout cerr endl printf scanf puts getline std vector string map set unordered_map unordered_set queue stack deque pair sort min max abs swap size push_back pop_back begin end length sqrt pow main make_pair first second reverse fill memset lower_bound upper_bound`.split(/\s+/),
);
const PY_KEYWORDS = new Set(
  `and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None
  print input int float str len range list dict set tuple map sum min max abs sorted enumerate zip open split join append pop sort reverse strip format sqrt pow bool any all reversed isinstance self`.split(/\s+/),
);

const isIdStart = (c: string) => /[A-Za-z_]/.test(c);
const isIdChar = (c: string) => /[A-Za-z0-9_]/.test(c);
const isDigit = (c: string) => c >= "0" && c <= "9";
const OPS3 = new Set(["<<=", ">>=", "...", "**=", "//="]);
const OPS2 = new Set(["==", "!=", "<=", ">=", "&&", "||", "++", "--", "+=", "-=", "*=", "/=", "%=", "<<", ">>", "->", "::", "**", "//", ":=", "&=", "|=", "^="]);

export function tokenize(code: string, language: "cpp" | "python"): Token[] {
  const kw = language === "cpp" ? CPP_KEYWORDS : PY_KEYWORDS;
  const out: Token[] = [];
  const n = code.length;
  let i = 0;
  let line = 1;
  let lineStart = true; // no token yet on the current line
  const push = (t: string, l: number) => {
    out.push({ t, line: l });
    lineStart = false;
  };
  const skipLine = () => {
    while (i < n && code[i] !== "\n") i++;
  };

  while (i < n) {
    const c = code[i]!;
    if (c === "\n") {
      line++;
      i++;
      lineStart = true;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r" || c === "\\") {
      i++;
      continue;
    }
    // comment
    if (language === "cpp" && c === "/" && code[i + 1] === "/") {
      skipLine();
      continue;
    }
    if (language === "cpp" && c === "/" && code[i + 1] === "*") {
      i += 2;
      while (i < n && !(code[i] === "*" && code[i + 1] === "/")) {
        if (code[i] === "\n") line++;
        i++;
      }
      i += 2;
      continue;
    }
    if (language === "python" && c === "#") {
      skipLine();
      continue;
    }
    // #include / using namespace / import: carry no copying signal
    if (language === "cpp" && c === "#" && lineStart) {
      skipLine();
      continue;
    }
    if (language === "cpp" && lineStart && code.startsWith("using", i) && !isIdChar(code[i + 5] ?? " ")) {
      skipLine();
      continue;
    }
    if (language === "python" && lineStart && (code.startsWith("import ", i) || code.startsWith("from ", i))) {
      skipLine();
      continue;
    }
    // strings / chars (including f/r/b prefixes in Python)
    let strStart = -1;
    if (c === '"' || c === "'") strStart = i;
    else if (language === "python" && /[rRbBfFuU]/.test(c) && (code[i + 1] === '"' || code[i + 1] === "'")) strStart = i + 1;
    else if (language === "python" && /[rRbBfF]/.test(c) && /[rRbBfF]/.test(code[i + 1] ?? "") && (code[i + 2] === '"' || code[i + 2] === "'")) strStart = i + 2;
    if (strStart >= 0) {
      const startLine = line;
      const q = code[strStart]!;
      const triple = language === "python" && code.startsWith(q.repeat(3), strStart);
      i = strStart + (triple ? 3 : 1);
      while (i < n) {
        if (code[i] === "\\") {
          if (code[i + 1] === "\n") line++;
          i += 2;
          continue;
        }
        if (triple ? code.startsWith(q.repeat(3), i) : code[i] === q) {
          i += triple ? 3 : 1;
          break;
        }
        if (code[i] === "\n") {
          line++;
          if (!triple) break; // unterminated string: stop at end of line
        }
        i++;
      }
      push("LIT", startLine);
      continue;
    }
    if (isDigit(c) || (c === "." && isDigit(code[i + 1] ?? ""))) {
      i++;
      while (i < n && (isIdChar(code[i]!) || code[i] === "." || ((code[i] === "+" || code[i] === "-") && /[eE]/.test(code[i - 1]!) && !/^0[xX]/.test(code.slice(i - 3, i))))) i++;
      push("LIT", line);
      continue;
    }
    if (isIdStart(c)) {
      const s = i;
      while (i < n && isIdChar(code[i]!)) i++;
      const w = code.slice(s, i);
      push(kw.has(w) ? w : "ID", line);
      continue;
    }
    const three = code.slice(i, i + 3);
    const two = code.slice(i, i + 2);
    if (OPS3.has(three)) {
      push(three, line);
      i += 3;
    } else if (OPS2.has(two)) {
      push(two, line);
      i += 2;
    } else {
      push(c, line);
      i++;
    }
  }
  return out;
}

/** k-gram: string key + position of the first token. */
function grams(tokens: Token[], k = K): { key: string; at: number }[] {
  const out: { key: string; at: number }[] = [];
  for (let i = 0; i + k <= tokens.length; i++) {
    let key = tokens[i]!.t;
    for (let j = 1; j < k; j++) key += " " + tokens[i + j]!.t;
    out.push({ key, at: i });
  }
  return out;
}

type Prepared = { tokens: Token[]; all: { key: string; at: number }[]; set: Set<string> };

export function findMatchedLines(tokens: Token[], all: { key: string; at: number }[], shared: Set<string>): MatchedLines[] {
  const lines = new Set<number>();
  for (const g of all) {
    if (!shared.has(g.key)) continue;
    for (let j = 0; j < K; j++) lines.add(tokens[g.at + j]!.line);
  }
  const sorted = [...lines].sort((a, b) => a - b);
  const ranges: MatchedLines[] = [];
  for (const l of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && l - last.to_line <= 2) last.to_line = l; // allow a 1-line gap
    else ranges.push({ from_line: l, to_line: l });
  }
  const len = (r: MatchedLines) => r.to_line - r.from_line + 1;
  let kept = ranges.filter((r) => len(r) >= 3);
  if (kept.length === 0 && ranges.length > 0) kept = [ranges.reduce((a, b) => (len(b) > len(a) ? b : a))];
  kept = kept.sort((a, b) => len(b) - len(a) || a.from_line - b.from_line).slice(0, MAX_RANGES);
  return kept.sort((a, b) => a.from_line - b.from_line);
}

const riskOf = (s: number): RiskLevel => (s >= 80 ? "high" : s >= 50 ? "medium" : "low");

function explain(sim: number, ranges: MatchedLines[], other: string | null, risk: RiskLevel): string {
  if (!other || sim === 0) return "Không phát hiện đoạn mã nào giống với bài khác trong cùng lượt quét.";
  const rs = ranges.map((r) => (r.from_line === r.to_line ? `${r.from_line}` : `${r.from_line}–${r.to_line}`)).join(", ");
  const where = ranges.length ? `ở dòng ${rs}` : "rải rác";
  if (risk === "high") return `Hai bài giống cấu trúc ${where} (${sim}%), chỉ khác tên biến, định dạng hoặc giá trị hằng; nghi ngờ sao chép với bài ${other}.`;
  if (risk === "medium") return `Có đoạn giống cấu trúc với bài ${other} ${where} (${sim}%); có thể do cùng hướng giải, nên đối chiếu thêm.`;
  return `Chỉ giống một phần nhỏ với bài ${other} ${where} (${sim}%), nhiều khả năng do cùng hướng giải thông thường.`;
}

export function computeMockResults(
  request: SimilarityScanRequest,
  opts: { scanId: string; reportBaseUrl: string },
): SimilarityResult[] {
  const lang = request.language;
  const templateKeys = new Set(grams(tokenize(request.template_code ?? "", lang)).map((g) => g.key));
  const subs = request.submissions;
  const n = subs.length;

  // 1. grams of each submission, minus template grams
  const prepared: Prepared[] = subs.map((s) => {
    const tokens = tokenize(s.source_code, lang);
    const all = grams(tokens).filter((g) => !templateKeys.has(g.key));
    return { tokens, all, set: new Set(all.map((g) => g.key)) };
  });

  // 2. drop overly common grams (> 50% of submissions, minimum 3 submissions)
  if (n >= 3) {
    const df = new Map<string, number>();
    for (const p of prepared) for (const k of p.set) df.set(k, (df.get(k) ?? 0) + 1);
    for (const p of prepared) {
      p.all = p.all.filter((g) => {
        const d = df.get(g.key)!;
        return !(d >= 3 && d > n / 2);
      });
      p.set = new Set(p.all.map((g) => g.key));
    }
  }

  return subs.map((s, i) => {
    const a = prepared[i]!;
    let best = 0;
    let bestJ = -1;
    let bestShared = new Set<string>();
    if (a.set.size > 0) {
      const conf = Math.min(1, a.set.size / MIN_GRAMS);
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const shared = new Set<string>();
        for (const k of a.set) if (prepared[j]!.set.has(k)) shared.add(k);
        const sim = Math.round((shared.size / a.set.size) * conf * 1000) / 10;
        if (sim > best) {
          best = sim;
          bestJ = j;
          bestShared = shared;
        }
      }
    }
    const matched = bestJ >= 0 ? subs[bestJ]!.submission_id : null;
    const matched_lines = bestJ >= 0 ? findMatchedLines(a.tokens, a.all, bestShared) : [];
    const risk = riskOf(best);
    return {
      submission_id: s.submission_id,
      student_id: s.student_id,
      max_similarity: best,
      matched_with_submission_id: matched,
      matched_lines,
      ai_explanation: explain(best, matched_lines, matched, risk),
      risk_level: risk,
      report_url: `${opts.reportBaseUrl}/reports/${opts.scanId}/${s.submission_id}`,
    };
  });
}
