import Editor from "@monaco-editor/react";
import type { Language } from "@code-arena/shared";

export function CodeEditor({
  value,
  onChange,
  language,
  readOnly = false,
  height = 480,
}: {
  value: string;
  onChange?: (v: string) => void;
  language: Language;
  readOnly?: boolean;
  height?: number | string;
}) {
  return (
    <div className="overflow-hidden rounded-md border border-gray-300">
      <Editor
        height={height}
        language={language}
        value={value}
        onChange={(v) => onChange?.(v ?? "")}
        loading={<p className="p-4 text-sm text-gray-500">Đang tải trình soạn thảo…</p>}
        options={{ minimap: { enabled: false }, readOnly, fontSize: 14, scrollBeyondLastLine: false, automaticLayout: true }}
      />
    </div>
  );
}
