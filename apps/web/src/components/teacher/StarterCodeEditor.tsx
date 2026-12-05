import { defaultStarter, parseTemplate, templateFor, type FunctionSignature, type Language, type StarterCode } from "@code-arena/shared";
import { RotateCcw } from "lucide-react";
import { CodeEditor } from "@/components/CodeEditor";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

const LANG_NAME: Record<Language, string> = { python: "Python", cpp: "C++" };
const MARKERS: Record<Language, [string, string]> = {
  python: ["# @student-begin", "# @student-end"],
  cpp: ["// @student-begin", "// @student-end"],
};

/** Error messages for every enabled template that doesn't parse (used to block saving). */
export function starterIssues(languages: Language[], starter: StarterCode): string[] {
  const out: string[] = [];
  for (const l of languages) {
    const t = starter[l];
    if (t === undefined) continue;
    const r = parseTemplate(t);
    if (!r.ok) out.push(`Khung code ${LANG_NAME[l]}: ${r.error}`);
  }
  return out;
}

export function StarterCodeEditor({
  signature, languages, value, onChange,
}: {
  signature: FunctionSignature;
  languages: Language[];
  value: StarterCode;
  onChange: (v: StarterCode) => void;
}) {
  const set = (l: Language, t: string | undefined) => {
    const next = { ...value };
    if (t === undefined) delete next[l]; else next[l] = t;
    onChange(next);
  };

  return (
    <Card>
      <CardHeader><CardTitle>Khung code</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">
          Mặc định sinh viên nhận code sinh từ chữ ký hàm và được sửa toàn bộ. Bật khung riêng để khoá phần ngoài vùng sinh viên sửa.
        </p>
        {languages.map((l) => {
          const t = value[l];
          const on = t !== undefined;
          const parsed = on ? parseTemplate(t) : null;
          const [b, e] = MARKERS[l];
          return (
            <div key={l} className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3">
              <div className="flex items-center gap-3">
                <Switch id={`starter-${l}`} checked={on} onCheckedChange={(c) => set(l, c ? defaultStarter(signature, l) : undefined)} />
                <Label htmlFor={`starter-${l}`} className="font-normal">
                  <b>{LANG_NAME[l]}</b>: Dùng khung code riêng (khoá phần ngoài vùng sinh viên sửa)
                </Label>
              </div>
              {on ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    Đặt phần sinh viên được sửa giữa hai dòng <code className="font-mono">{b}</code> và <code className="font-mono">{e}</code> (mỗi dòng chỉ chứa dấu này). Nội dung giữa hai dòng là code mặc định; mọi thứ còn lại bị khoá. Cần ít nhất một vùng, không lồng nhau.
                  </p>
                  <CodeEditor value={t} onChange={(v) => set(l, v)} language={l} height={320} />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {parsed && !parsed.ok
                      ? <p className="text-sm text-destructive">{parsed.error}</p>
                      : <p className="text-sm text-muted-foreground">{parsed?.ok ? `${parsed.value.regions.length} vùng sinh viên được sửa` : ""}</p>}
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button type="button" variant="outline" size="sm"><RotateCcw />Tạo lại từ chữ ký hàm</Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Tạo lại khung code {LANG_NAME[l]}?</AlertDialogTitle>
                          <AlertDialogDescription>Nội dung hiện tại sẽ bị thay bằng khung sinh từ chữ ký hàm.</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Huỷ</AlertDialogCancel>
                          <AlertDialogAction onClick={() => set(l, defaultStarter(signature, l))}>Tạo lại</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </>
              ) : (
                <details>
                  <summary className="cursor-pointer text-sm text-muted-foreground">Dùng code sinh tự động (xem trước)</summary>
                  <pre className="mt-2 overflow-auto rounded-md bg-background p-3 font-mono text-[13px]">{templateFor(signature, l)}</pre>
                </details>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
