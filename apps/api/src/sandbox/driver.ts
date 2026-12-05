import { CPP_TYPE, type FunctionSignature, type ValueType } from "@code-arena/shared";
import type { Language, RunTestsResult } from "./types";

/**
 * "Write a function" grading (LeetCode style): combine the student's code with a system-generated driver.
 * The driver reads stdin = JSON array of arguments (canonical form from normalizeTestCase), calls the function,
 * then prints ONLY `serializeValue(returnType, result)` to stdout. All student output
 * (print / cout / printf) is redirected to stderr while loading the code and calling the function.
 *
 * Python: the driver comes first; the student's code is embedded as a string and run with
 *   `compile(src, "solution.py", "exec")` -> line numbers in tracebacks / SyntaxError match the student's
 *   code (driver frames are trimmed from the traceback). `__name__` = "solution" so the student's
 *   `if __name__ == "__main__":` block does not run. stdin is fully read before the code is loaded
 *   (the student's input() hits EOF instead of swallowing the test).
 * C++: the student's code comes first (keeping line numbers in compile errors), the driver is appended:
 *   a minimal JSON parser, argument variables are correctly typed lvalues (accepts `T`, `T&`, `const T&`),
 *   and fd 1 is dup2'd to stderr while the function is called.
 *
 * "Compile-error-like" failures only detectable at run time (Python: SyntaxError, function not found,
 * wrong parameter count) are printed by the driver after the CE_MARKER line on stderr; `applyDriverVerdicts`
 * turns those tests into CE.
 */

export type WrappedCode = {
  /** Code sent to the sandbox. */
  code: string;
  /** Number of lines the driver inserts before the student's code (for line-number mapping). Currently always 0 for both languages. */
  studentLineOffset: number;
};

/** Marker line on stderr: what follows is a CE-style error message. */
export const CE_MARKER = "__CODE_ARENA_CE__";

const callText = (sig: FunctionSignature) => `${sig.functionName}(${sig.params.map((p) => p.name).join(", ")})`;

/** Attach the driver to the student's code. Pure, no I/O. */
export function wrapWithDriver(language: Language, signature: FunctionSignature, studentCode: string): WrappedCode {
  return language === "python"
    ? { code: pythonDriver(signature, studentCode), studentLineOffset: 0 }
    : { code: cppDriver(signature, studentCode), studentLineOffset: 0 };
}

/**
 * Static check before sending to the sandbox. Returns a CE message (no run needed) or null.
 * Currently only: C++ defining its own main.
 */
export function driverPrecheck(language: Language, signature: FunctionSignature, studentCode: string): string | null {
  if (language === "cpp" && /\bmain\s*\(/.test(stripCppCommentsAndStrings(studentCode))) {
    return `Không viết hàm main — hệ thống tự gọi hàm \`${signature.functionName}\``;
  }
  return null;
}

/** Strip C++ comments, strings and char literals (replaced with spaces) so keyword search is safe. */
export function stripCppCommentsAndStrings(src: string): string {
  return src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|R"([^(\s]*)\([\s\S]*?\)\1"|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, " ");
}

/**
 * Post-process sandbox results for wrapped code: a test whose stderr contains CE_MARKER -> CE (the message after the marker
 * becomes compileError), and remove the marker from every displayed string.
 */
export function applyDriverVerdicts(res: RunTestsResult): RunTestsResult {
  const strip = (s: string) => {
    const i = s.indexOf(CE_MARKER);
    return i < 0 ? s : (s.slice(0, i) + s.slice(i + CE_MARKER.length).replace(/^\r?\n/, "")).trim();
  };
  let compileError = res.compileError === null ? null : strip(res.compileError);
  const tests = res.tests.map((t) => {
    if (!t.stderr.includes(CE_MARKER)) return t;
    const msg = strip(t.stderr);
    compileError ??= msg;
    return { ...t, verdict: "CE" as const, stdout: "", stderr: msg };
  });
  return { compileError, tests };
}

/**
 * Add a Vietnamese explanation to C++ compile errors caused by a wrong function name / signature
 * (the error points at the call line inside the driver, which is confusing for students).
 */
export function explainCompileError(language: Language, signature: FunctionSignature, compileError: string | null): string | null {
  if (language !== "cpp" || !compileError) return compileError;
  const fn = signature.functionName; // identifier: safe in a RegExp
  const notFound = new RegExp(`(undeclared identifier '${fn}'|'${fn}' was not declared in this scope)`);
  const mismatch = new RegExp(`no matching function for call to '${fn}\\b`);
  if (notFound.test(compileError)) {
    return `Không tìm thấy hàm \`${fn}\` — hãy giữ đúng tên hàm trong code khung\n\n${compileError}`;
  }
  if (mismatch.test(compileError)) {
    return `Hàm \`${fn}\` không khớp chữ ký hệ thống gọi: ${cppDecl(signature)} — hãy giữ đúng chữ ký trong code khung\n\n${compileError}`;
  }
  return compileError;
}

/** Result of "every test is CE" without calling the sandbox (used by driverPrecheck). */
export function allCompileError(message: string, testIds: string[]): RunTestsResult {
  return {
    compileError: message,
    tests: testIds.map((testId) => ({ testId, verdict: "CE", timeMs: null, memoryKb: null, stdout: "", stderr: "" })),
  };
}

// =====================================================================================
// Python
// =====================================================================================

/** Shared Python driver; per-assignment parameters are passed to __ca_main at the end of the file. */
const PY_DRIVER = String.raw`import sys as __ca_sys
import io as __ca_io
import json as __ca_json
import traceback as __ca_traceback
import linecache as __ca_linecache
import inspect as __ca_inspect
import re as __ca_re
from decimal import Decimal as __ca_Decimal, ROUND_HALF_UP as __ca_HALF_UP, localcontext as __ca_localcontext

__ca_PY = {"int": "int", "long": "int", "double": "float", "bool": "bool", "string": "str"}
__ca_SURR = __ca_re.compile("[\ud800-\udfff]")


def __ca_pyname(t):
    return ("list[" + __ca_pyname(t[:-2]) + "]") if t.endswith("[]") else __ca_PY[t]


def __ca_in(t, v):
    if t.endswith("[]"):
        return [__ca_in(t[:-2], e) for e in v]
    if t == "double":
        return float(v)
    if t in ("int", "long"):
        return int(v)
    return v


class __ca_TypeErr(Exception):
    pass


def __ca_out(t, v, path):
    """Validate + normalize the return value; wrong type -> __ca_TypeErr(message)."""
    if t.endswith("[]"):
        if isinstance(v, (list, tuple)):
            return [__ca_out(t[:-2], e, path + "[" + str(i) + "]") for i, e in enumerate(v)]
    elif t in ("int", "long"):
        if isinstance(v, int) and not isinstance(v, bool):
            return int(v)
    elif t == "double":
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            return float(v)
    elif t == "bool":
        if isinstance(v, bool):
            return v
    elif t == "string":
        if isinstance(v, str):
            return str(v)
    got = "None" if v is None else type(v).__name__
    raise __ca_TypeErr((path, got, __ca_pyname(t)))


def __ca_fixed(x):
    # Like JS Number.prototype.toFixed(6): round half away from zero on the exact binary value.
    if x != x:
        return "NaN"
    if x in (float("inf"), float("-inf")):
        return "Infinity" if x > 0 else "-Infinity"
    if abs(x) >= 1e21:
        return repr(x)
    with __ca_localcontext() as ctx:
        ctx.prec = 100
        s = format(__ca_Decimal(x).quantize(__ca_Decimal("0.000001"), rounding=__ca_HALF_UP), "f")
    return "0.000000" if s == "-0.000000" else s


def __ca_quote(s):
    # Like JSON.stringify: ensure_ascii=False keeps Unicode as is; lone surrogates -> \uXXXX.
    q = __ca_json.dumps(s, ensure_ascii=False)
    return __ca_SURR.sub(lambda m: "\\u%04x" % ord(m.group(0)), q)


def __ca_ser(t, v):
    if t.endswith("[]"):
        return "[" + ",".join(__ca_ser(t[:-2], e) for e in v) + "]"
    if t in ("int", "long"):
        return str(v)
    if t == "double":
        return __ca_fixed(v)
    if t == "bool":
        return "true" if v else "false"
    return __ca_quote(v)


def __ca_main(src, fn, names, types, ret):
    out = __ca_sys.stdout.buffer
    err = __ca_sys.stderr
    raw = __ca_sys.stdin.buffer.read().decode("utf-8")
    __ca_sys.stdin = __ca_io.StringIO("")
    __ca_linecache.cache["solution.py"] = (len(src), None, src.splitlines(True), "solution.py")

    def ce(msg):
        err.write("${CE_MARKER}\n" + msg.rstrip() + "\n")
        err.flush()
        __ca_sys.exit(1)

    def report(e):
        tb = e.__traceback__
        while tb is not None and tb.tb_frame.f_code.co_filename != "solution.py":
            tb = tb.tb_next
        err.write("".join(__ca_traceback.format_exception(type(e), e, tb)))
        err.flush()
        __ca_sys.exit(1)

    try:
        code = compile(src, "solution.py", "exec", dont_inherit=True)
    except (SyntaxError, ValueError) as e:
        ce("".join(__ca_traceback.format_exception_only(type(e), e)))

    args = [__ca_in(t, v) for t, v in zip(types, __ca_json.loads(raw))]
    ns = {"__name__": "solution", "__builtins__": __builtins__}
    sig = fn + "(" + ", ".join(names) + ")"

    __ca_sys.stdout = err
    try:
        exec(code, ns)
        f = ns.get(fn)
        if not callable(f) and isinstance(ns.get("Solution"), type) and hasattr(ns["Solution"], fn):
            f = getattr(ns["Solution"](), fn)
    except BaseException as e:
        report(e)
    if not callable(f):
        ce("Không tìm thấy hàm \x60" + fn + "\x60 — hãy giữ đúng tên hàm trong code khung")
    try:
        __ca_inspect.signature(f).bind(*args)
    except TypeError:
        ce("Hàm \x60" + fn + "\x60 phải nhận đúng " + str(len(names)) + " tham số: " + sig + " — hãy giữ đúng chữ ký trong code khung")
    except ValueError:
        pass
    try:
        r = f(*args)
        __ca_sys.stdout.flush()
    except BaseException as e:
        report(e)
    __ca_sys.stdout = __ca_sys.__stdout__

    try:
        r = __ca_out(ret, r, "")
    except __ca_TypeErr as e:
        path, got, need = e.args[0]
        if path:
            err.write("Phần tử " + path + " trong kết quả của \x60" + fn + "\x60 có kiểu " + got + ", cần " + need + "\n")
        elif got == "None":
            err.write("Hàm \x60" + fn + "\x60 trả về None (thiếu return?), cần " + need + "\n")
        else:
            err.write("Hàm \x60" + fn + "\x60 trả về kiểu " + got + ", cần " + need + "\n")
        err.flush()
        return
    out.write((__ca_ser(ret, r) + "\n").encode("utf-8"))
    out.flush()
`;

function pythonDriver(sig: FunctionSignature, src: string): string {
  // JSON.stringify yields a valid Python string literal (same escape syntax).
  const lit = (v: unknown) => JSON.stringify(v);
  return (
    `${PY_DRIVER}\n# ---- Code Arena: nạp code sinh viên (solution.py) rồi gọi hàm ${callText(sig)} ----\n` +
    `__ca_main(${lit(src)}, ${lit(sig.functionName)}, ${lit(sig.params.map((p) => p.name))}, ` +
    `${lit(sig.params.map((p) => p.type))}, ${lit(sig.returnType)})\n`
  );
}

// =====================================================================================
// C++
// =====================================================================================

/** C++ type used in the driver (always std:: — the student may not have `using namespace std`). */
function cppType(t: ValueType): string {
  if (t.endsWith("[]")) return `std::vector<${cppType(t.slice(0, -2) as ValueType)}>`;
  return t === "string" ? "std::string" : CPP_TYPE[t];
}

/** Expression that reads a value of type t from parser `p`. */
function cppParse(t: ValueType, p: string, depth = 0): string {
  if (t.endsWith("[]")) {
    const inner = t.slice(0, -2) as ValueType;
    const q = `__ca_q${depth}`;
    return `__ca::p_vec<${cppType(inner)}>(${p}, [](__ca::P& ${q}) { return ${cppParse(inner, q, depth + 1)}; })`;
  }
  switch (t) {
    case "int":
      return `(int)__ca::p_i64(${p})`;
    case "long":
      return `(long long)__ca::p_i64(${p})`;
    case "double":
      return `__ca::p_f64(${p})`;
    case "bool":
      return `__ca::p_bool(${p})`;
    default:
      return `__ca::p_str(${p})`;
  }
}

/** Statement that writes value `v` of type t into std::string `o`. */
function cppWrite(t: ValueType, o: string, v: string, depth = 0): string {
  if (t.endsWith("[]")) {
    const inner = t.slice(0, -2) as ValueType;
    const [oo, e] = [`__ca_o${depth}`, `__ca_e${depth}`];
    const elem = inner === "bool" ? "bool" : `const ${cppType(inner)}&`;
    return `__ca::w_vec(${o}, ${v}, [](std::string& ${oo}, ${elem} ${e}) { ${cppWrite(inner, oo, e, depth + 1)} });`;
  }
  switch (t) {
    case "int":
    case "long":
      return `__ca::w_i64(${o}, (long long)(${v}));`;
    case "double":
      return `__ca::w_f64(${o}, ${v});`;
    case "bool":
      return `__ca::w_bool(${o}, ${v});`;
    default:
      return `__ca::w_str(${o}, ${v});`;
  }
}

const CPP_LIB = String.raw`// The student may "#define int long long": temporarily drop the macro for the driver library part.
#pragma push_macro("int")
#undef int
#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <iterator>
#include <string>
#include <vector>
#include <unistd.h>

namespace __ca {
struct P {
  const std::string& s;
  size_t i;
  explicit P(const std::string& str) : s(str), i(0) {}
  void ws() { while (i < s.size() && (s[i] == ' ' || s[i] == '\n' || s[i] == '\r' || s[i] == '\t')) ++i; }
  [[noreturn]] void fail() {
    std::fprintf(stderr, "Code Arena: input test không hợp lệ (vị trí %lu)\n", (unsigned long)i);
    std::exit(3);
  }
  void expect(char c) { ws(); if (i >= s.size() || s[i] != c) fail(); ++i; }
  bool peek(char c) { ws(); return i < s.size() && s[i] == c; }
};

inline long long p_i64(P& p) {
  p.ws();
  const char* b = p.s.c_str() + p.i;
  char* e = nullptr;
  long long v = std::strtoll(b, &e, 10);
  if (e == b) p.fail();
  p.i += (size_t)(e - b);
  return v;
}

inline double p_f64(P& p) {
  p.ws();
  const char* b = p.s.c_str() + p.i;
  char* e = nullptr;
  double v = std::strtod(b, &e);
  if (e == b) p.fail();
  p.i += (size_t)(e - b);
  return v;
}

inline bool p_bool(P& p) {
  p.ws();
  if (p.s.compare(p.i, 4, "true") == 0) { p.i += 4; return true; }
  if (p.s.compare(p.i, 5, "false") == 0) { p.i += 5; return false; }
  p.fail();
}

inline unsigned p_hex4(P& p) {
  if (p.i + 4 > p.s.size()) p.fail();
  unsigned v = 0;
  for (int k = 0; k < 4; ++k) {
    char c = p.s[p.i++];
    v <<= 4;
    if (c >= '0' && c <= '9') v |= (unsigned)(c - '0');
    else if (c >= 'a' && c <= 'f') v |= (unsigned)(c - 'a' + 10);
    else if (c >= 'A' && c <= 'F') v |= (unsigned)(c - 'A' + 10);
    else p.fail();
  }
  return v;
}

inline void put_utf8(std::string& o, unsigned cp) {
  if (cp < 0x80) o += (char)cp;
  else if (cp < 0x800) { o += (char)(0xC0 | (cp >> 6)); o += (char)(0x80 | (cp & 0x3F)); }
  else if (cp < 0x10000) { o += (char)(0xE0 | (cp >> 12)); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
  else { o += (char)(0xF0 | (cp >> 18)); o += (char)(0x80 | ((cp >> 12) & 0x3F)); o += (char)(0x80 | ((cp >> 6) & 0x3F)); o += (char)(0x80 | (cp & 0x3F)); }
}

inline std::string p_str(P& p) {
  p.expect('"');
  std::string o;
  for (;;) {
    if (p.i >= p.s.size()) p.fail();
    char c = p.s[p.i++];
    if (c == '"') return o;
    if (c != '\\') { o += c; continue; }
    if (p.i >= p.s.size()) p.fail();
    char e = p.s[p.i++];
    switch (e) {
      case '"': o += '"'; break;
      case '\\': o += '\\'; break;
      case '/': o += '/'; break;
      case 'b': o += '\b'; break;
      case 'f': o += '\f'; break;
      case 'n': o += '\n'; break;
      case 'r': o += '\r'; break;
      case 't': o += '\t'; break;
      case 'u': {
        unsigned cp = p_hex4(p);
        if (cp >= 0xD800 && cp < 0xDC00 && p.s.compare(p.i, 2, "\\u") == 0) {
          size_t save = p.i;
          p.i += 2;
          unsigned lo = p_hex4(p);
          if (lo >= 0xDC00 && lo < 0xE000) cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
          else p.i = save;
        }
        put_utf8(o, cp);
        break;
      }
      default: p.fail();
    }
  }
}

template <class T, class F>
std::vector<T> p_vec(P& p, F f) {
  std::vector<T> v;
  p.expect('[');
  if (p.peek(']')) { ++p.i; return v; }
  for (;;) {
    v.push_back(f(p));
    if (p.peek(',')) { ++p.i; continue; }
    p.expect(']');
    return v;
  }
}

inline void w_i64(std::string& o, long long v) { o += std::to_string(v); }

// Like JS Number.prototype.toFixed(6) (round half away from zero on the exact value), -0 -> 0.000000.
inline void w_f64(std::string& o, double v) {
  if (std::isnan(v)) { o += "NaN"; return; }
  if (std::isinf(v)) { o += v < 0 ? "-Infinity" : "Infinity"; return; }
  char buf[512];
  double a = std::fabs(v);
  if (a >= 1e21) {  // JS switches to the shortest exponent form, e.g. 1e+21
    for (int prec = 0; prec < 17; ++prec) {
      std::snprintf(buf, sizeof buf, "%.*e", prec, a);
      if (std::strtod(buf, nullptr) == a) break;
    }
    if (v < 0) o += '-';
    std::string s(buf);
    size_t ep = s.find('e');
    std::string m = s.substr(0, ep), ex = s.substr(ep + 2);
    while (ex.size() > 1 && ex[0] == '0') ex.erase(0, 1);
    o += m + "e" + s[ep + 1] + ex;
    return;
  }
  std::snprintf(buf, sizeof buf, "%.40f", a);  // glibc prints exact decimal digits
  std::string s(buf);
  size_t dot = s.find('.');
  std::string d = s.substr(0, dot) + s.substr(dot + 1, 6);
  if (s[dot + 7] >= '5') {
    long k = (long)d.size() - 1;
    for (; k >= 0; --k) {
      if (d[k] == '9') d[k] = '0';
      else { ++d[k]; break; }
    }
    if (k < 0) d.insert(d.begin(), '1');
  }
  if (v < 0 && d.find_first_not_of('0') != std::string::npos) o += '-';
  o += d.substr(0, d.size() - 6);
  o += '.';
  o += d.substr(d.size() - 6);
}

inline void w_bool(std::string& o, bool v) { o += v ? "true" : "false"; }

// Escape like JSON.stringify; bytes >= 0x80 are kept as is (UTF-8).
inline void w_str(std::string& o, const std::string& s) {
  static const char* hex = "0123456789abcdef";
  o += '"';
  for (unsigned char c : s) {
    switch (c) {
      case '"': o += "\\\""; break;
      case '\\': o += "\\\\"; break;
      case '\b': o += "\\b"; break;
      case '\f': o += "\\f"; break;
      case '\n': o += "\\n"; break;
      case '\r': o += "\\r"; break;
      case '\t': o += "\\t"; break;
      default:
        if (c < 0x20) { o += "\\u00"; o += hex[c >> 4]; o += hex[c & 15]; }
        else o += (char)c;
    }
  }
  o += '"';
}

template <class V, class F>
void w_vec(std::string& o, const V& v, F f) {
  o += '[';
  bool first = true;
  for (auto it = v.begin(); it != v.end(); ++it) {
    if (!first) o += ',';
    first = false;
    f(o, *it);
  }
  o += ']';
}
}  // namespace __ca
#pragma pop_macro("int")
`;

const cppDecl = (sig: FunctionSignature) =>
  `${CPP_TYPE[sig.returnType]} ${sig.functionName}(${sig.params.map((p) => `${CPP_TYPE[p.type]} ${p.name}`).join(", ")})`;

function cppDriver(sig: FunctionSignature, src: string): string {
  const call = callText(sig);
  const decl = cppDecl(sig);
  const args = sig.params.map((_, i) => `__ca_a${i}`);
  const reads = sig.params
    .map((p, i) => `${i > 0 ? "  __ca_p.expect(',');\n" : ""}  ${cppType(p.type)} ${args[i]} = ${cppParse(p.type, "__ca_p")};`)
    .join("\n");
  const body = [
    "signed main() {",
    "  std::string __ca_in((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());",
    "  __ca::P __ca_p(__ca_in);",
    "  __ca_p.expect('[');",
    reads,
    "  __ca_p.expect(']');",
    "  std::cout.flush();",
    "  std::fflush(stdout);",
    "  const auto __ca_saved = ::dup(1);",
    "  ::dup2(2, 1);  // output của sinh viên → stderr",
    `  // ---- Code Arena gọi hàm của bạn với chữ ký: ${decl} ----`,
    `  ${cppType(sig.returnType)} __ca_r = ${sig.functionName}(${args.join(", ")});  // Code Arena: ${call}`,
    "  std::cout.flush();",
    "  std::fflush(stdout);",
    "  ::dup2(__ca_saved, 1);",
    "  ::close(__ca_saved);",
    "  std::string __ca_out;",
    `  ${cppWrite(sig.returnType, "__ca_out", "__ca_r")}`,
    "  __ca_out += '\\n';",
    "  std::fwrite(__ca_out.data(), 1, __ca_out.size(), stdout);",
    "  std::fflush(stdout);",
    "  return 0;",
    "}",
  ].filter((l) => l !== "");
  const sep = src.endsWith("\n") ? "" : "\n";
  return `${src}${sep}\n// ==== Code Arena: phần dưới do hệ thống thêm vào để gọi hàm ${call} — không cần sửa ====\n${CPP_LIB}\n${body.join("\n")}\n`;
}
