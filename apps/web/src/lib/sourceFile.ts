import type { Language } from "@code-arena/shared";

/** Same limit as submitInputSchema.sourceCode on the API. */
export const MAX_SOURCE_CHARS = 100_000;

const EXTENSIONS: Record<string, Language> = {
  py: "python",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  "c++": "cpp",
};

/** File picker filter for the given languages. */
export function acceptFor(languages: Language[]): string {
  return Object.entries(EXTENSIONS)
    .filter(([, l]) => languages.includes(l))
    .map(([ext]) => `.${ext}`)
    .join(",");
}

export type SourceFileResult = { ok: true; language: Language; code: string } | { ok: false; message: string };

/**
 * Reads an uploaded single-file solution (.py / .cpp …): detects the language from the extension and checks it is
 * allowed, that the file is text and within the size limit. The code then goes into the editor like typed code.
 */
export async function readSourceFile(file: File, allowed: Language[]): Promise<SourceFileResult> {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const language = EXTENSIONS[ext];
  if (!language) return { ok: false, message: `Không nhận file .${ext}. Chỉ nhận ${acceptFor(allowed)}.` };
  if (!allowed.includes(language))
    return { ok: false, message: `Bài này không cho nộp ${language === "cpp" ? "C++" : "Python"}.` };
  if (file.size > MAX_SOURCE_CHARS * 4) return { ok: false, message: "File quá lớn." };
  const code = (await file.text()).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (code.includes("\0")) return { ok: false, message: "File không phải mã nguồn dạng văn bản." };
  if (code.length > MAX_SOURCE_CHARS) return { ok: false, message: `File vượt quá ${MAX_SOURCE_CHARS.toLocaleString("vi-VN")} ký tự.` };
  if (!code.trim()) return { ok: false, message: "File rỗng." };
  return { ok: true, language, code };
}
