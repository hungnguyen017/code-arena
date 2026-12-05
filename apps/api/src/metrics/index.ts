/**
 * Static source-code metrics (C++ / Python). Pure TypeScript, no dependencies, runs in Workers.
 *
 * Definitions:
 * - loc: number of lines in the file (a trailing newline does not add a line; empty file = 0).
 * - sloc: number of lines with code (not blank, not comment-only). Docstring-only lines
 *   (Python) count as comments. #include/#define lines (C++) and lines inside multi-line strings count as code.
 * - commentLines: number of lines containing a comment or docstring (including code lines with a trailing comment,
 *   and every line inside a block comment).
 * - maxNestingDepth: maximum nesting depth of control blocks (if/elif/else, for, while, do, switch,
 *   try/except/catch/finally, with). Function/class bodies do NOT increase depth; else/elif/else-if share the depth of if.
 *   Example: a function with a for containing an if containing a while = 3. Python relies on indentation; C++ relies on braces and also
 *   brace-less single-statement bodies (`for (...) if (...) x++;` = 2). Lambdas do not increase depth.
 * - functionCount: Python: every `def` (including methods, nested functions, async). C++: function definitions with a body
 *   (free functions, methods in class/struct, `A::f(...) {`); declarations, lambdas and control statements are not counted.
 * - longestFunctionLines: number of lines from the signature to the end of the body of the longest function (0 if none).
 * - styleIssues (at most 50, sorted by line): line_too_long (> 100 chars), trailing_whitespace,
 *   mixed_indentation, naming_convention (Python only), short_identifier, deep_nesting (nesting > 3, once per
 *   function), long_function (> 60 lines).
 *
 * This is a heuristic analysis (not a full parser); see its limits in test/metrics.test.ts.
 */
import type { CodeMetrics, Language, LineRange, StyleIssue } from "@code-arena/shared";

const MAX_LINE = 100;
const MAX_FN = 60;
const MAX_DEPTH = 3;
const MAX_ISSUES = 50;

interface Lexed {
  /** Source with comments, string contents (quotes kept) and #directive lines (C++) removed; same length. */
  ana: string;
  hasCode: boolean[];
  hasComment: boolean[];
  /** Line continues a previous structure (inside string/block comment/brackets/line continuation) -> not the start of a statement. */
  cont: boolean[];
}

interface Ctx {
  deepDone: boolean;
}

interface FnInfo {
  name: string;
  start: number; // 0-based
  end: number; // 0-based, inclusive
}

type Add = (line0: number, rule: string, message: string) => void;

const isWs = (c: string) => c === " " || c === "\t" || c === "\r";
const isIdChar = (c: string | undefined) =>
  c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "_");

// ---------------------------------------------------------------- lexers

function lexPython(src: string, n: number): Lexed {
  const L = src.length;
  const out: string[] = new Array(L);
  const hasCode: boolean[] = new Array(n + 2).fill(false);
  const hasComment: boolean[] = new Array(n + 2).fill(false);
  const cont: boolean[] = new Array(n + 2).fill(false);
  let line = 0;
  let bracket = 0;
  let backslash = false;
  let codeOnLine = false;
  const newLine = (inStr: boolean) => {
    line++;
    cont[line] = inStr || bracket > 0 || backslash;
    backslash = false;
    codeOnLine = false;
  };
  let i = 0;
  while (i < L) {
    const c = src.charAt(i);
    if (c === "\n") {
      out[i] = c;
      i++;
      newLine(false);
      continue;
    }
    if (c === "#") {
      hasComment[line] = true;
      while (i < L && src.charAt(i) !== "\n") out[i++] = " ";
      continue;
    }
    if (c === '"' || c === "'") {
      const triple = src.charAt(i + 1) === c && src.charAt(i + 2) === c;
      if (triple) {
        const q3 = c + c + c;
        let j = i + 3;
        let end = L;
        while (j < L) {
          if (src.charAt(j) === "\\") j += 2;
          else if (src.charAt(j) === c && src.charAt(j + 1) === c && src.charAt(j + 2) === c) {
            end = j + 3;
            break;
          } else j++;
        }
        if (end > L) end = L;
        let doc = !codeOnLine && bracket === 0;
        if (doc) {
          let k = end;
          while (k < L && isWs(src.charAt(k))) k++;
          doc = k >= L || src.charAt(k) === "\n" || src.charAt(k) === "#";
        }
        const closed = end >= i + 6 && src.startsWith(q3, end - 3) && end - 3 >= i + 3;
        for (let k = i; k < end; k++) {
          const ch = src.charAt(k);
          if (ch === "\n") {
            out[k] = ch;
            newLine(true);
            if (doc) hasComment[line] = true;
            else hasCode[line] = true;
          } else {
            const isDelim = !doc && (k < i + 3 || (closed && k >= end - 3));
            out[k] = isDelim ? ch : " ";
            if (doc) hasComment[line] = true;
            else if (!isWs(ch)) hasCode[line] = true;
          }
        }
        if (!doc) {
          hasCode[line] = true;
          codeOnLine = true;
        }
        i = end;
        continue;
      }
      out[i] = c;
      let j = i + 1;
      while (j < L) {
        const ch = src.charAt(j);
        if (ch === "\\") {
          out[j++] = " ";
          if (j < L && src.charAt(j) !== "\n") out[j++] = " ";
          continue;
        }
        if (ch === c) {
          out[j++] = c;
          break;
        }
        if (ch === "\n") break;
        out[j++] = " ";
      }
      hasCode[line] = true;
      codeOnLine = true;
      i = j;
      continue;
    }
    out[i] = c;
    if (!isWs(c)) {
      hasCode[line] = true;
      codeOnLine = true;
      if (c === "(" || c === "[" || c === "{") bracket++;
      else if (c === ")" || c === "]" || c === "}") {
        if (bracket > 0) bracket--;
      } else if (c === "\\" && (src.charAt(i + 1) === "\n" || (src.charAt(i + 1) === "\r" && src.charAt(i + 2) === "\n"))) backslash = true;
    }
    i++;
  }
  return { ana: out.join(""), hasCode, hasComment, cont };
}

function lexCpp(src: string, n: number): Lexed {
  const L = src.length;
  const out: string[] = new Array(L);
  const hasCode: boolean[] = new Array(n + 2).fill(false);
  const hasComment: boolean[] = new Array(n + 2).fill(false);
  const cont: boolean[] = new Array(n + 2).fill(false);
  let line = 0;
  let codeOnLine = false;
  let dirStart = -1;
  const newLine = (inMulti: boolean) => {
    line++;
    cont[line] = inMulti;
    codeOnLine = false;
  };
  const blank = (a: number, b: number) => {
    for (let k = a; k < b; k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  while (i < L) {
    const c = src.charAt(i);
    if (c === "\n") {
      let spliced = false;
      if (dirStart >= 0) {
        const p = src.charAt(i - 1) === "\r" ? src.charAt(i - 2) : src.charAt(i - 1);
        if (p === "\\") spliced = true;
        else {
          blank(dirStart, i);
          dirStart = -1;
        }
      }
      out[i] = c;
      i++;
      newLine(spliced);
      continue;
    }
    if (c === "/" && src.charAt(i + 1) === "/") {
      hasComment[line] = true;
      while (i < L && src.charAt(i) !== "\n") out[i++] = " ";
      continue;
    }
    if (c === "/" && src.charAt(i + 1) === "*") {
      hasComment[line] = true;
      out[i] = out[i + 1] = " ";
      i += 2;
      while (i < L) {
        if (src.charAt(i) === "*" && src.charAt(i + 1) === "/") {
          out[i] = out[i + 1] = " ";
          i += 2;
          break;
        }
        if (src.charAt(i) === "\n") {
          out[i++] = "\n";
          newLine(true);
          hasComment[line] = true;
        } else out[i++] = " ";
      }
      continue;
    }
    if (c === '"') {
      const pr = src.charAt(i - 1);
      if (pr === "R" && (i < 2 || !isIdChar(src.charAt(i - 2)) || "LuU8".includes(src.charAt(i - 2)))) {
        // raw string R"delim( ... )delim"
        let j = i + 1;
        while (j < L && src.charAt(j) !== "(" && j - i <= 17) j++;
        const endTok = ")" + src.slice(i + 1, j) + '"';
        const k = src.indexOf(endTok, j);
        const end = k < 0 ? L : k + endTok.length;
        out[i] = '"';
        for (let p = i + 1; p < end; p++) {
          if (src.charAt(p) === "\n") {
            out[p] = "\n";
            newLine(true);
          } else out[p] = " ";
          hasCode[line] = true;
        }
        if (k >= 0) out[end - 1] = '"';
        hasCode[line] = true;
        codeOnLine = true;
        i = end;
        continue;
      }
    }
    if (c === '"' || c === "'") {
      if (c === "'" && isIdChar(src.charAt(i - 1))) {
        // digit separator (1'000'000) if the preceding word starts with a digit
        let w = i - 1;
        while (w > 0 && isIdChar(src.charAt(w - 1))) w--;
        if (src.charAt(w) >= "0" && src.charAt(w) <= "9") {
          out[i++] = " ";
          continue;
        }
      }
      out[i] = c;
      let j = i + 1;
      while (j < L) {
        const ch = src.charAt(j);
        if (ch === "\\") {
          out[j++] = " ";
          if (j < L && src.charAt(j) !== "\n") out[j++] = " ";
          continue;
        }
        if (ch === c) {
          out[j++] = c;
          break;
        }
        if (ch === "\n") break;
        out[j++] = " ";
      }
      hasCode[line] = true;
      codeOnLine = true;
      i = j;
      continue;
    }
    out[i] = c;
    if (!isWs(c)) {
      if (c === "#" && !codeOnLine && dirStart < 0) dirStart = i;
      hasCode[line] = true;
      codeOnLine = true;
    }
    i++;
  }
  if (dirStart >= 0) blank(dirStart, L);
  return { ana: out.join(""), hasCode, hasComment, cont };
}

// ---------------------------------------------------------------- shared helpers

/** Single-letter names considered too short (only flags letters that hurt readability; i j k n m x y z a b c d s t e u v w _ and UPPERCASE are mostly ignored). */
const SHORT_OK = new Set("ijknmxyzabcdstuvwe_".split(""));
function isBadShort(name: string): boolean {
  if (name.length !== 1) return false;
  if (SHORT_OK.has(name)) return false;
  if (name >= "A" && name <= "Z") return name === "O" || name === "I";
  return true;
}

function snake(name: string): string {
  return name.replace(/([A-Z])/g, (m) => "_" + m.toLowerCase());
}
const CAMEL = /^_*[a-z][a-z0-9]*[A-Z]/;

function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(" || c === "[" || c === "{" || c === "<") depth++;
    else if (c === ")" || c === "]" || c === "}" || c === ">") depth--;
    if (c === "," && depth <= 0) {
      parts.push(cur);
      cur = "";
    } else cur += c;
  }
  parts.push(cur);
  return parts;
}

function finishFn(fns: FnInfo[], f: FnInfo, add: Add) {
  fns.push(f);
  const len = f.end - f.start + 1;
  if (len > MAX_FN) add(f.start, "long_function", `Hàm "${f.name}" dài ${len} dòng (> ${MAX_FN})`);
}

// ---------------------------------------------------------------- Python

const PY_CTRL = /^(?:async\s+)?(if|elif|else|for|while|try|except|finally|with)\b/;
const PY_DEF = /^(?:async\s+)?def\s+([A-Za-z_]\w*)/;
const PY_CLASS = /^class\s+([A-Za-z_]\w*)/;
const PY_ASSIGN = /^([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s*(?::[^=]*)?=(?!=)/;

function analyzePython(lx: Lexed, n: number, add: Add): { maxDepth: number; fns: FnInfo[] } {
  const lines = lx.ana.split("\n");
  const offs: number[] = new Array(lines.length);
  let acc = 0;
  for (let i = 0; i < lines.length; i++) {
    offs[i] = acc;
    acc += (lines[i] ?? "").length + 1;
  }
  type Entry = { indent: number; kind: "ctrl" | "def" | "class"; start: number; name: string; ctx: Ctx };
  const stack: Entry[] = [];
  const fns: FnInfo[] = [];
  const moduleCtx: Ctx = { deepDone: false };
  const seenShort = new Set<string>();
  const seenCamel = new Set<string>();
  let maxDepth = 0;
  let ctrlCount = 0;
  let last = -1;

  const pop = (e: Entry) => {
    if (e.kind === "ctrl") ctrlCount--;
    else if (e.kind === "def") finishFn(fns, { name: e.name, start: e.start, end: Math.max(last, e.start) }, add);
  };

  for (let ln = 0; ln < n; ln++) {
    if (!lx.hasCode[ln]) continue;
    if (lx.cont[ln]) {
      last = ln;
      continue;
    }
    const raw = lines[ln] ?? "";
    let indent = 0;
    let p = 0;
    for (; p < raw.length; p++) {
      const c = raw[p];
      if (c === " ") indent++;
      else if (c === "\t") indent = (indent + 8) & ~7;
      else if (c !== "\r") break;
    }
    const text = raw.slice(p).trimEnd();
    if (!text) continue;
    for (let top = stack[stack.length - 1]; top && top.indent >= indent; top = stack[stack.length - 1]) pop(stack.pop()!);

    const mDef = PY_DEF.exec(text);
    const mCls = mDef ? null : PY_CLASS.exec(text);
    const mCtrl = mDef || mCls ? null : PY_CTRL.exec(text);
    if (mDef) {
      const name = mDef[1] ?? "";
      if (CAMEL.test(name) && !/^__\w+__$/.test(name))
        add(ln, "naming_convention", `Hàm "${name}" nên đặt theo snake_case (${snake(name)})`);
      // parameters
      const open = lx.ana.indexOf("(", (offs[ln] ?? 0) + p + mDef[0].length - name.length);
      if (open >= 0) {
        let depth = 0;
        let close = open;
        for (; close < lx.ana.length; close++) {
          const c = lx.ana[close];
          if (c === "(" || c === "[" || c === "{") depth++;
          else if (c === ")" || c === "]" || c === "}") {
            depth--;
            if (depth === 0) break;
          }
        }
        for (const part of splitTopLevel(lx.ana.slice(open + 1, close))) {
          const m = /^\s*\*{0,2}\s*([A-Za-z_]\w*)/.exec(part);
          const pn = m?.[1] ?? "";
          if (pn && isBadShort(pn) && !seenShort.has(pn)) {
            seenShort.add(pn);
            add(ln, "short_identifier", `Tham số "${pn}"`+` có tên quá ngắn, nên đặt tên có ý nghĩa`);
          }
        }
      }
      stack.push({ indent, kind: "def", start: ln, name, ctx: { deepDone: false } });
    } else if (mCls) {
      const name = mCls[1] ?? "";
      if (!/^_*[A-Z][A-Za-z0-9]*$/.test(name)) add(ln, "naming_convention", `Lớp "${name}" nên đặt theo CapWords`);
      stack.push({ indent, kind: "class", start: ln, name, ctx: moduleCtx });
    } else if (mCtrl) {
      ctrlCount++;
      const d = ctrlCount;
      if (d > maxDepth) maxDepth = d;
      if (d > MAX_DEPTH) {
        let ctx = moduleCtx;
        for (let k = stack.length - 1; k >= 0; k--)
          if (stack[k]?.kind === "def") {
            ctx = stack[k]!.ctx;
            break;
          }
        if (!ctx.deepDone) {
          ctx.deepDone = true;
          add(ln, "deep_nesting", `Lồng nhau quá sâu (${d} cấp, > ${MAX_DEPTH})`);
        }
      }
      stack.push({ indent, kind: "ctrl", start: ln, name: "", ctx: moduleCtx });
    } else {
      const m = PY_ASSIGN.exec(text);
      if (m) {
        for (const nm of (m[1] ?? "").split(",").map((s) => s.trim())) {
          if (CAMEL.test(nm) && !seenCamel.has(nm)) {
            seenCamel.add(nm);
            add(ln, "naming_convention", `Biến "${nm}" nên đặt theo snake_case (${snake(nm)})`);
          }
          if (isBadShort(nm) && !seenShort.has(nm)) {
            seenShort.add(nm);
            add(ln, "short_identifier", `Biến "${nm}" có tên quá ngắn, nên đặt tên có ý nghĩa`);
          }
        }
      }
    }
    last = ln;
  }
  while (stack.length) pop(stack.pop()!);
  return { maxDepth, fns };
}

// ---------------------------------------------------------------- C++

const CPP_NOFN = new Set([
  "alignas", "__attribute__", "decltype", "noexcept", "sizeof", "static_assert", "requires", "throw",
  "__declspec", "if", "for", "while", "switch", "catch", "return",
]);
const CPP_NONDECL = new Set([
  "return", "delete", "else", "throw", "goto", "co_return", "break", "continue", "case", "default", "new",
  "typedef", "using", "namespace", "static_assert", "co_yield", "co_await", "sizeof",
]);

function analyzeCpp(lx: Lexed, add: Add): { maxDepth: number; fns: FnInfo[] } {
  // tokenize
  const src = lx.ana;
  const L = src.length;
  const T: string[] = [];
  const Ln: number[] = [];
  let line = 0;
  for (let i = 0; i < L; ) {
    const c = src.charAt(i);
    if (c === "\n") {
      line++;
      i++;
    } else if (isWs(c)) i++;
    else if (isIdChar(c) || c === "$") {
      let j = i + 1;
      if (c >= "0" && c <= "9") while (j < L && (isIdChar(src.charAt(j)) || src.charAt(j) === ".")) j++;
      else while (j < L && (isIdChar(src.charAt(j)) || src.charAt(j) === "$")) j++;
      T.push(src.slice(i, j));
      Ln.push(line);
      i = j;
    } else if (c === '"' || c === "'") {
      const e = src.indexOf(c, i + 1);
      const end = e < 0 ? L : e;
      T.push('"');
      Ln.push(line);
      for (let k = i + 1; k < end; k++) if (src.charAt(k) === "\n") line++;
      i = end + 1;
    } else {
      T.push(c);
      Ln.push(line);
      i++;
    }
  }
  const n = T.length;
  const tk = (k: number): string => T[k] ?? "";
  const lnOf = (k: number): number => Ln[k] ?? 0;
  const isId = (k: number) => {
    const t = tk(k);
    return /^[A-Za-z_$]/.test(t);
  };
  const close = (k: number): number => {
    let d = 0;
    for (; k < n; k++) {
      const t = tk(k);
      if (t === "(" || t === "[" || t === "{") d++;
      else if (t === ")" || t === "]" || t === "}") {
        d--;
        if (d === 0) return k;
      }
    }
    return n;
  };
  const skipAngle = (k: number): number => {
    let d = 0;
    for (; k < n; k++) {
      const t = tk(k);
      if (t === "<") d++;
      else if (t === ">") {
        d--;
        if (d === 0) return k + 1;
      } else if (t === ";" || t === "(" || t === ")" || t === "{" || t === "}") return -1;
    }
    return -1;
  };

  let maxDepth = 0;
  const seenShort = new Set<string>();
  const touch = (d: number, tl: number, ctx: Ctx) => {
    if (d > maxDepth) maxDepth = d;
    if (d > MAX_DEPTH && !ctx.deepDone) {
      ctx.deepDone = true;
      add(tl, "deep_nesting", `Lồng nhau quá sâu (${d} cấp, > ${MAX_DEPTH})`);
    }
  };
  const flagShort = (name: string, tl: number, what: string) => {
    if (isBadShort(name) && !seenShort.has(name)) {
      seenShort.add(name);
      add(tl, "short_identifier", `${what} "${name}" có tên quá ngắn, nên đặt tên có ý nghĩa`);
    }
  };

  const checkDecl = (i: number) => {
    if (!isId(i) || CPP_NONDECL.has(tk(i))) return;
    let j = i;
    let words = 0;
    let name = "";
    while (j < n) {
      const c = tk(j);
      if (isId(j)) {
        if (CPP_NONDECL.has(c)) return;
        words++;
        name = c;
        j++;
      } else if (c === ":" && tk(j + 1) === ":") j += 2;
      else if (c === "<") {
        j = skipAngle(j);
        if (j < 0) return;
      } else if (c === "*" || c === "&") j++;
      else break;
    }
    const term = tk(j);
    if (words >= 2 && (term === "=" || term === ";" || term === "[" || term === "{" || term === ","))
      flagShort(name, lnOf(i), "Biến");
  };

  const simple = (i: number, depth: number, ctx: Ctx): number => {
    checkDecl(i);
    let j = i;
    let par = 0;
    while (j < n) {
      const c = tk(j);
      if (c === "(" || c === "[") par++;
      else if (c === ")" || c === "]") par--;
      else if (c === ";" && par <= 0) return j + 1;
      else if (c === "}") return j > i ? j : j + 1;
      else if (c === "{") {
        const p = tk(j - 1);
        if (j > i && (p === ")" || p === "]" || p === "mutable" || p === "noexcept")) {
          j = block(j + 1, depth, ctx) + 1; // lambda body
        } else j = close(j) + 1;
        continue;
      }
      j++;
    }
    return n;
  };

  const stmt = (i: number, depth: number, ctx: Ctx): number => {
    if (i >= n) return n;
    const t = tk(i);
    if (t === "}") return i;
    if (t === ";") return i + 1;
    if (t === "{") return block(i + 1, depth, ctx) + 1;
    if (t === "if") {
      const d = depth + 1;
      touch(d, lnOf(i), ctx);
      i++;
      if (tk(i) === "constexpr" || tk(i) === "consteval" || tk(i) === "!") i++;
      if (tk(i) === "consteval") i++;
      if (tk(i) === "(") i = close(i) + 1;
      i = stmt(i, d, ctx);
      if (tk(i) === "else") {
        i++;
        i = tk(i) === "if" ? stmt(i, depth, ctx) : stmt(i, d, ctx);
      }
      return i;
    }
    if (t === "for" || t === "while" || t === "switch") {
      const d = depth + 1;
      touch(d, lnOf(i), ctx);
      i++;
      if (tk(i) === "(") i = close(i) + 1;
      return stmt(i, d, ctx);
    }
    if (t === "do") {
      const d = depth + 1;
      touch(d, lnOf(i), ctx);
      i = stmt(i + 1, d, ctx);
      if (tk(i) === "while") {
        i++;
        if (tk(i) === "(") i = close(i) + 1;
        if (tk(i) === ";") i++;
      }
      return i;
    }
    if (t === "try") {
      const d = depth + 1;
      touch(d, lnOf(i), ctx);
      i = stmt(i + 1, d, ctx);
      while (tk(i) === "catch") {
        touch(d, lnOf(i), ctx);
        i++;
        if (tk(i) === "(") i = close(i) + 1;
        i = stmt(i, d, ctx);
      }
      return i;
    }
    if (t === "case" || (t === "default" && tk(i + 1) === ":")) {
      let j = i + 1;
      while (j < n && tk(j) !== ";" && !(tk(j) === ":" && tk(j + 1) !== ":" && tk(j - 1) !== ":")) j++;
      return tk(j) === ":" ? j + 1 : j;
    }
    if (isId(i) && tk(i + 1) === ":" && tk(i + 2) !== ":" && !CPP_NONDECL.has(t)) return i + 2; // label
    return simple(i, depth, ctx);
  };

  /** Walks statements up to the matching '}'; returns the index of '}' (or n). */
  function block(i: number, depth: number, ctx: Ctx): number {
    while (i < n && tk(i) !== "}") i = stmt(i, depth, ctx);
    return i;
  }

  // declarations at global / namespace / class scope
  const fns: FnInfo[] = [];
  let stmtStart = 0;
  let fnParen = -1;
  let hasEq = false;
  let typeKw = "";
  let sawOp = false;
  let ctorInit = false;
  const reset = (k: number) => {
    stmtStart = k;
    fnParen = -1;
    hasEq = false;
    typeKw = "";
    sawOp = false;
    ctorInit = false;
  };
  let i = 0;
  while (i < n) {
    const c = tk(i);
    if (c === ";") {
      i++;
      reset(i);
    } else if (c === "}") {
      i++;
      reset(i);
    } else if (c === "(") {
      if (fnParen < 0 && !hasEq && (sawOp || (isId(i - 1) && !CPP_NOFN.has(tk(i - 1))))) fnParen = i;
      i = close(i) + 1;
    } else if (c === "template" && tk(i + 1) === "<") {
      let d = 0;
      let k = i + 1;
      for (; k < n; k++) {
        if (tk(k) === "<") d++;
        else if (tk(k) === ">" && --d === 0) break;
      }
      i = k + 1;
    } else if (c === "class" || c === "struct" || c === "union" || c === "namespace" || c === "enum" || c === "extern") {
      if (!typeKw && fnParen < 0 && !hasEq) typeKw = c;
      i++;
    } else if (c === "operator") {
      sawOp = true;
      i++;
    } else if (c === "=") {
      if (!sawOp) hasEq = true;
      i++;
    } else if (c === ":" && tk(i + 1) === ":") i += 2;
    else if (c === ":") {
      const p = tk(i - 1);
      if (p === "public" || p === "private" || p === "protected") reset(i + 1);
      else if (fnParen >= 0) ctorInit = true;
      i++;
    } else if (c === "{") {
      const p = tk(i - 1);
      if (ctorInit && fnParen >= 0 && (isId(i - 1) || p === ">")) i = close(i) + 1;
      else if (typeKw && fnParen < 0) {
        if (typeKw === "enum") i = close(i) + 1;
        else {
          i++;
          reset(i);
        }
      } else if (hasEq && !sawOp) i = close(i) + 1;
      else if (fnParen >= 0) {
        const ctx: Ctx = { deepDone: false };
        const pe = close(fnParen);
        let seg: string[] = [];
        let d = 0;
        const flushSeg = () => {
          const eq = seg.indexOf("=");
          const s2 = eq >= 0 ? seg.slice(0, eq) : seg;
          if (s2.length >= 2) {
            const nm = s2[s2.length - 1];
            if (nm && /^[A-Za-z_]/.test(nm)) flagShort(nm, lnOf(fnParen), "Tham số");
          }
          seg = [];
        };
        for (let k = fnParen + 1; k < pe; k++) {
          const t = tk(k);
          if (t === "(" || t === "[" || t === "{" || t === "<") d++;
          else if (t === ")" || t === "]" || t === "}" || t === ">") d--;
          if (t === "," && d <= 0) flushSeg();
          else seg.push(t);
        }
        flushSeg();
        const e = block(i + 1, 0, ctx);
        finishFn(fns, { name: tk(fnParen - 1), start: lnOf(Math.min(stmtStart, n - 1)), end: lnOf(Math.min(e, n - 1)) }, add);
        i = e + 1;
        reset(i);
      } else {
        i = close(i) + 1;
        reset(i);
      }
    } else i++;
  }
  return { maxDepth, fns };
}

// ---------------------------------------------------------------- entry

export function computeMetrics(language: Language, source: string): CodeMetrics {
  const rawLines = source.split("\n");
  let n = rawLines.length;
  if (n > 0 && rawLines[n - 1] === "") n--;
  if (source === "") n = 0;

  const issues: StyleIssue[] = [];
  const add: Add = (line0, rule, message) => issues.push({ line: line0 + 1, rule, message });

  const lx = language === "python" ? lexPython(source, n) : lexCpp(source, n);

  let sloc = 0;
  let commentLines = 0;
  let firstTab = -1;
  let firstSpace = -1;
  for (let ln = 0; ln < n; ln++) {
    if (lx.hasCode[ln]) sloc++;
    if (lx.hasComment[ln]) commentLines++;
    let line = rawLines[ln] ?? "";
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (line.length > MAX_LINE) add(ln, "line_too_long", `Dòng dài ${line.length} ký tự (> ${MAX_LINE})`);
    const last = line.charCodeAt(line.length - 1);
    if (line.length > 0 && (last === 32 || last === 9)) add(ln, "trailing_whitespace", "Có khoảng trắng thừa ở cuối dòng");
    if (lx.cont[ln]) continue;
    const c0 = line.charCodeAt(0);
    if (c0 !== 32 && c0 !== 9) continue;
    let p = 0;
    let sp = false;
    let tb = false;
    while (p < line.length) {
      const c = line.charCodeAt(p);
      if (c === 32) sp = true;
      else if (c === 9) tb = true;
      else break;
      p++;
    }
    if (p === line.length) continue; // whitespace-only line
    if (sp && tb) add(ln, "mixed_indentation", "Thụt lề trộn lẫn tab và dấu cách trên cùng một dòng");
    else if (tb) {
      if (firstTab < 0) firstTab = ln;
    } else if (firstSpace < 0) firstSpace = ln;
  }
  if (firstTab >= 0 && firstSpace >= 0)
    add(Math.max(firstTab, firstSpace), "mixed_indentation", "Tệp dùng cả tab lẫn dấu cách để thụt lề");

  const res = language === "python" ? analyzePython(lx, n, add) : analyzeCpp(lx, add);
  let longest = 0;
  for (const f of res.fns) longest = Math.max(longest, f.end - f.start + 1);

  issues.sort((a, b) => a.line - b.line);
  return {
    loc: n,
    sloc,
    commentLines,
    maxNestingDepth: res.maxDepth,
    functionCount: res.fns.length,
    longestFunctionLines: longest,
    styleIssues: issues.slice(0, MAX_ISSUES),
  };
}

/**
 * Metrics for the student's lines only (teacher starter code does not count). Each editable region is analysed on its own
 * and style issue lines are shifted back to real line numbers of the full file. Totals are summed; nesting/longest take the max.
 * With `ranges` null/empty the whole file is analysed.
 */
export function computeStudentMetrics(language: Language, source: string, ranges: LineRange[] | null | undefined): CodeMetrics {
  if (!ranges) return computeMetrics(language, source);
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const total: CodeMetrics = { loc: 0, sloc: 0, commentLines: 0, maxNestingDepth: 0, functionCount: 0, longestFunctionLines: 0, styleIssues: [] };
  for (const r of ranges) {
    if (r.to < r.from) continue;
    const m = computeMetrics(language, lines.slice(r.from - 1, r.to).join("\n"));
    total.loc += m.loc;
    total.sloc += m.sloc;
    total.commentLines += m.commentLines;
    total.maxNestingDepth = Math.max(total.maxNestingDepth, m.maxNestingDepth);
    total.functionCount += m.functionCount;
    total.longestFunctionLines = Math.max(total.longestFunctionLines, m.longestFunctionLines);
    for (const s of m.styleIssues) total.styleIssues.push({ ...s, line: s.line + r.from - 1 });
  }
  total.styleIssues.sort((a, b) => a.line - b.line);
  total.styleIssues = total.styleIssues.slice(0, MAX_ISSUES);
  return total;
}
