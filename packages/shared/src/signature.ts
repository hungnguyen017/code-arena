import { z } from "zod";

/**
 * Bài tập kiểu "viết hàm" (giống LeetCode): giảng viên khai báo chữ ký hàm,
 * hệ thống tự gọi hàm với tham số của từng test và so sánh giá trị trả về.
 *
 * Định dạng test case:
 *   - input          = mảng JSON các đối số, theo thứ tự tham số. Vd `[1, 2]`, `[[1,-2,3], 2]`.
 *   - expectedOutput = giá trị JSON trả về. Vd `3`, `[3,1]`, `"abc"`, `true`.
 * Khi lưu, backend chuẩn hoá cả hai về dạng canonical (serializeValue) để so khớp chuỗi.
 *
 * Driver (do backend ghép vào sau code sinh viên) đọc stdin = input JSON, gọi hàm,
 * in kết quả bằng đúng quy tắc serializeValue. Mọi output khác của sinh viên (print/cout)
 * được chuyển sang stderr để không làm hỏng kết quả.
 */

export const valueTypeSchema = z.enum([
  "int",
  "long",
  "double",
  "bool",
  "string",
  "int[]",
  "long[]",
  "double[]",
  "bool[]",
  "string[]",
  "int[][]",
]);
export type ValueType = z.infer<typeof valueTypeSchema>;

export const VALUE_TYPE_LABEL: Record<ValueType, string> = {
  int: "int (số nguyên 32-bit)",
  long: "long (số nguyên 64-bit)",
  double: "double (số thực)",
  bool: "bool",
  string: "string",
  "int[]": "int[] (mảng số nguyên)",
  "long[]": "long[] (mảng số nguyên 64-bit)",
  "double[]": "double[] (mảng số thực)",
  "bool[]": "bool[]",
  "string[]": "string[] (mảng chuỗi)",
  "int[][]": "int[][] (ma trận số nguyên)",
};

/** Kiểu C++ tương ứng. */
export const CPP_TYPE: Record<ValueType, string> = {
  int: "int",
  long: "long long",
  double: "double",
  bool: "bool",
  string: "string",
  "int[]": "vector<int>",
  "long[]": "vector<long long>",
  "double[]": "vector<double>",
  "bool[]": "vector<bool>",
  "string[]": "vector<string>",
  "int[][]": "vector<vector<int>>",
};

/** Type hint Python tương ứng (chỉ để hiển thị trong code khung). */
export const PY_TYPE: Record<ValueType, string> = {
  int: "int",
  long: "int",
  double: "float",
  bool: "bool",
  string: "str",
  "int[]": "list[int]",
  "long[]": "list[int]",
  "double[]": "list[float]",
  "bool[]": "list[bool]",
  "string[]": "list[str]",
  "int[][]": "list[list[int]]",
};

const identifier = z
  .string()
  .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "chỉ gồm chữ, số, _ và không bắt đầu bằng số")
  .max(50);

export const functionSignatureSchema = z.object({
  functionName: identifier,
  params: z
    .array(z.object({ name: identifier, type: valueTypeSchema }))
    .max(8)
    .refine((ps) => new Set(ps.map((p) => p.name)).size === ps.length, "tên tham số bị trùng"),
  returnType: valueTypeSchema,
});
export type FunctionSignature = z.infer<typeof functionSignatureSchema>;

// ---------- Kiểm tra + chuẩn hoá giá trị ----------

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

/** Kiểm tra `v` (đã JSON.parse) có đúng kiểu không. Trả về thông báo lỗi hoặc null. */
export function checkValue(type: ValueType, v: unknown, path = "giá trị"): string | null {
  switch (type) {
    case "int":
      return Number.isInteger(v) && (v as number) >= INT32_MIN && (v as number) <= INT32_MAX
        ? null
        : `${path} phải là số nguyên 32-bit`;
    case "long":
      return Number.isSafeInteger(v) ? null : `${path} phải là số nguyên (tối đa ±2^53)`;
    case "double":
      return typeof v === "number" && Number.isFinite(v) ? null : `${path} phải là số`;
    case "bool":
      return typeof v === "boolean" ? null : `${path} phải là true/false`;
    case "string":
      return typeof v === "string" ? null : `${path} phải là chuỗi "..."`;
    default: {
      if (!Array.isArray(v)) return `${path} phải là mảng [...]`;
      const inner = type.slice(0, -2) as ValueType;
      for (let i = 0; i < v.length; i++) {
        const e = checkValue(inner, v[i], `${path}[${i}]`);
        if (e) return e;
      }
      return null;
    }
  }
}

/** Escape chuỗi giống JSON.stringify (driver Python/C++ phải in y hệt). */
function quote(s: string): string {
  return JSON.stringify(s);
}

/**
 * Chuẩn hoá giá trị thành chuỗi canonical: JSON không khoảng trắng; double in 6 chữ số thập phân
 * (vd 2.5 → `2.500000`, -0 → `0.000000`); bool `true`/`false`; chuỗi escape như JSON.stringify.
 * `v` phải đã qua checkValue.
 */
export function serializeValue(type: ValueType, v: unknown): string {
  switch (type) {
    case "int":
    case "long":
      return String(v);
    case "double": {
      const s = (v as number).toFixed(6);
      return s === "-0.000000" ? "0.000000" : s;
    }
    case "bool":
      return v ? "true" : "false";
    case "string":
      return quote(v as string);
    default: {
      const inner = type.slice(0, -2) as ValueType;
      return `[${(v as unknown[]).map((e) => serializeValue(inner, e)).join(",")}]`;
    }
  }
}

/** Chuẩn hoá đối số đầu vào: như serializeValue nhưng double giữ nguyên độ chính xác (JSON số ngắn nhất). */
export function serializeArg(type: ValueType, v: unknown): string {
  if (type === "double") return JSON.stringify(Object.is(v, -0) ? 0 : v);
  if (type.endsWith("[]")) {
    const inner = type.slice(0, -2) as ValueType;
    return `[${(v as unknown[]).map((e) => serializeArg(inner, e)).join(",")}]`;
  }
  return serializeValue(type, v);
}

export type ParsedTest = { ok: true; input: string; expectedOutput: string } | { ok: false; error: string };

/** Kiểm tra + chuẩn hoá một test case theo chữ ký hàm. */
export function normalizeTestCase(sig: FunctionSignature, input: string, expectedOutput: string): ParsedTest {
  let args: unknown;
  try {
    args = JSON.parse(input);
  } catch {
    return { ok: false, error: "input không phải JSON hợp lệ (dạng mảng đối số, vd [1, 2])" };
  }
  if (!Array.isArray(args)) return { ok: false, error: "input phải là mảng các đối số, vd [1, 2]" };
  if (args.length !== sig.params.length) {
    return { ok: false, error: `cần ${sig.params.length} đối số, nhận ${args.length}` };
  }
  for (let i = 0; i < sig.params.length; i++) {
    const e = checkValue(sig.params[i]!.type, args[i], sig.params[i]!.name);
    if (e) return { ok: false, error: e };
  }
  let ret: unknown;
  try {
    ret = JSON.parse(expectedOutput);
  } catch {
    return { ok: false, error: "output mong đợi không phải JSON hợp lệ (chuỗi phải đặt trong \"...\")" };
  }
  const e = checkValue(sig.returnType, ret, "output mong đợi");
  if (e) return { ok: false, error: e };
  return {
    ok: true,
    input: `[${sig.params.map((p, i) => serializeArg(p.type, args[i])).join(",")}]`,
    expectedOutput: serializeValue(sig.returnType, ret),
  };
}

/** Hiển thị lời gọi: `solve(1, 2)` hoặc `twoSum(nums = [1,2,3], k = 3)` khi nhiều tham số. Input lỗi → trả nguyên input. */
export function formatCall(sig: FunctionSignature, input: string, maxLen = 200): string {
  let args: unknown[];
  try {
    const parsed = JSON.parse(input);
    if (!Array.isArray(parsed)) return input;
    args = parsed;
  } catch {
    return input;
  }
  const parts = sig.params.map((p, i) => {
    const s = JSON.stringify(args[i]);
    return sig.params.length > 1 ? `${p.name} = ${s}` : s;
  });
  const call = `${sig.functionName}(${parts.join(", ")})`;
  return call.length > maxLen ? `${call.slice(0, maxLen - 1)}…` : call;
}

/** Input kiểu LeetCode: `a = 1, b = 2` / `nums = [2,7,11,15], target = 9`. Input lỗi → trả nguyên input. */
export function formatInput(sig: FunctionSignature, input: string, maxLen = 2000): string {
  let args: unknown[];
  try {
    const parsed = JSON.parse(input);
    if (!Array.isArray(parsed)) return input;
    args = parsed;
  } catch {
    return input;
  }
  const s = sig.params.map((p, i) => `${p.name} = ${JSON.stringify(args[i])}`).join(", ");
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

/** Code khung mặc định cho sinh viên. */
export function templateFor(sig: FunctionSignature, language: "cpp" | "python"): string {
  if (language === "python") {
    const params = sig.params.map((p) => `${p.name}: ${PY_TYPE[p.type]}`).join(", ");
    return `def ${sig.functionName}(${params}) -> ${PY_TYPE[sig.returnType]}:\n    # Viết code ở đây\n    pass\n`;
  }
  const params = sig.params
    .map((p) => (p.type.endsWith("]") || p.type === "string" ? `const ${CPP_TYPE[p.type]}& ${p.name}` : `${CPP_TYPE[p.type]} ${p.name}`))
    .join(", ");
  return `#include <bits/stdc++.h>\nusing namespace std;\n\n${CPP_TYPE[sig.returnType]} ${sig.functionName}(${params}) {\n    // Viết code ở đây\n}\n`;
}

/** Chữ ký dạng một dòng để hiển thị trong đề / prompt AI. */
export function signatureLine(sig: FunctionSignature, language: "cpp" | "python"): string {
  if (language === "python") {
    return `def ${sig.functionName}(${sig.params.map((p) => `${p.name}: ${PY_TYPE[p.type]}`).join(", ")}) -> ${PY_TYPE[sig.returnType]}`;
  }
  return `${CPP_TYPE[sig.returnType]} ${sig.functionName}(${sig.params.map((p) => `${CPP_TYPE[p.type]} ${p.name}`).join(", ")})`;
}
