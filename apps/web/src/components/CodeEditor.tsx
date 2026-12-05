import Editor from "@monaco-editor/react";
import type { Language } from "@code-arena/shared";
import { Skeleton } from "@/components/ui/skeleton";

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
    <div className="overflow-hidden rounded-md border">
      <Editor
        height={height}
        language={language}
        value={value}
        onChange={(v) => onChange?.(v ?? "")}
        loading={<Skeleton className="h-full w-full rounded-none" />}
        options={{ minimap: { enabled: false }, readOnly, fontSize: 14, scrollBeyondLastLine: false, automaticLayout: true }}
      />
    </div>
  );
}
