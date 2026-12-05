import { normalizeTestCase, type FunctionSignature, type ValueType } from "@code-arena/shared";
import { Trash2 } from "lucide-react";
import { useMemo } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type TestRow = {
  key: number;
  id?: string;
  /** Value of each parameter (JSON string), by position. */
  args: string[];
  expectedOutput: string;
  /** Mode for editing the whole argument array as JSON. */
  raw: boolean;
  rawInput: string;
  isSample: boolean;
  note: string;
};

const BIG = 2000;
const mono = "font-mono text-[13px] bg-background";

const PLACEHOLDER: Record<ValueType, string> = {
  int: "5",
  long: "5",
  double: "2.5",
  bool: "true",
  string: '"abc"',
  "int[]": "[1, 2, 3]",
  "long[]": "[1, 2, 3]",
  "double[]": "[1.5, 2.5]",
  "bool[]": "[true, false]",
  "string[]": '["a", "b"]',
  "int[][]": "[[1,2],[3,4]]",
};

/** Input string (JSON array of arguments) of a test. */
export function testInput(t: TestRow, n: number): string {
  if (t.raw) return t.rawInput;
  return `[${Array.from({ length: n }, (_, i) => t.args[i] ?? "").join(", ")}]`;
}

/** Split the stored canonical input into per-parameter values; on error, fall back to raw mode. */
export function splitInput(input: string): Pick<TestRow, "args" | "raw" | "rawInput"> {
  try {
    const v = JSON.parse(input);
    if (Array.isArray(v)) return { args: v.map((x) => JSON.stringify(x)), raw: false, rawInput: input };
  } catch {
    /* fall through to raw */
  }
  return { args: [], raw: true, rawInput: input };
}

function size(s: string): string {
  return s.length >= 1e6 ? `${(s.length / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(s.length / 1e3))} KB`;
}

export function TestCaseEditor({
  index, test, sig, canDelete, onChange, onDelete,
}: {
  index: number;
  test: TestRow;
  sig: FunctionSignature;
  canDelete: boolean;
  onChange: (p: Partial<TestRow>) => void;
  onDelete: () => void;
}) {
  const n = sig.params.length;
  const input = testInput(test, n);
  const error = useMemo(() => {
    const touched = test.raw ? input.trim() !== "" || test.expectedOutput.trim() !== "" : test.args.some((a) => a.trim()) || test.expectedOutput.trim() !== "";
    if (!touched) return null;
    if (!test.raw) {
      const missing = sig.params.findIndex((_, i) => !(test.args[i] ?? "").trim());
      if (missing >= 0) return `Chưa nhập giá trị cho "${sig.params[missing]!.name}"`;
    }
    if (!test.expectedOutput.trim()) return "Chưa nhập kết quả trả về mong đợi";
    const r = normalizeTestCase(sig, input, test.expectedOutput);
    return r.ok ? null : r.error;
  }, [sig, input, test.raw, test.args, test.expectedOutput]);

  const toRaw = () => onChange({ raw: true, rawInput: input });
  const toFields = () => {
    try {
      const v = JSON.parse(test.rawInput);
      if (!Array.isArray(v)) throw new Error();
      onChange({ raw: false, args: v.map((x) => JSON.stringify(x)) });
    } catch {
      toast.error("Input không phải mảng JSON hợp lệ, không chuyển được về dạng từng tham số.");
    }
  };

  const expectedBig = test.expectedOutput.length > BIG;
  const hasBig = expectedBig || test.args.some((a) => a.length > BIG);

  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3">
      <b>Test {index + 1}</b>
      {test.raw ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`raw-${test.key}`}>Input (mảng JSON các đối số)</Label>
          <Textarea id={`raw-${test.key}`} className={`${mono} min-h-24`} value={test.rawInput} spellCheck={false} onChange={(e) => onChange({ rawInput: e.target.value })} />
          <div><Button type="button" variant="outline" size="sm" onClick={toFields}>Sửa từng tham số</Button></div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {sig.params.map((p, i) => {
            const v = test.args[i] ?? "";
            const setArg = (s: string) => {
              const args = [...test.args];
              while (args.length < n) args.push("");
              args[i] = s;
              onChange({ args });
            };
            return (
              <div key={i} className="flex flex-col gap-2">
                <Label htmlFor={`arg-${test.key}-${i}`}>
                  <span className="font-mono">{p.name}: {p.type}</span>
                </Label>
                {v.length > BIG ? (
                  <div className="flex h-9 items-center rounded-md border bg-background px-3 text-sm text-muted-foreground">Dữ liệu lớn: {size(v)}</div>
                ) : (
                  <Input id={`arg-${test.key}-${i}`} className={mono} value={v} placeholder={PLACEHOLDER[p.type]} spellCheck={false} onChange={(e) => setArg(e.target.value)} />
                )}
              </div>
            );
          })}
          {n === 0 && <p className="text-sm text-muted-foreground">Hàm không có tham số (input là []).</p>}
        </div>
      )}
      {hasBig && !test.raw && (
        <div><Button type="button" variant="outline" size="sm" onClick={toRaw}>Sửa dạng JSON</Button></div>
      )}
      {!test.raw && n > 0 && !hasBig && (
        <div><Button type="button" variant="link" size="sm" className="h-auto p-0 text-muted-foreground" onClick={toRaw}>Sửa dạng JSON</Button></div>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor={`out-${test.key}`}>Kết quả trả về mong đợi <span className="font-mono text-muted-foreground">({sig.returnType})</span></Label>
        {expectedBig && !test.raw ? (
          <div className="flex h-9 items-center rounded-md border bg-background px-3 text-sm text-muted-foreground">Dữ liệu lớn: {size(test.expectedOutput)}</div>
        ) : (
          <Input id={`out-${test.key}`} className={mono} value={test.expectedOutput} placeholder={PLACEHOLDER[sig.returnType]} spellCheck={false} onChange={(e) => onChange({ expectedOutput: e.target.value })} />
        )}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Checkbox id={`sample-${test.key}`} checked={test.isSample} onCheckedChange={(v) => onChange({ isSample: v === true })} />
          <Label htmlFor={`sample-${test.key}`}>Test mẫu (SV thấy)</Label>
        </div>
        <Input className="min-w-48 flex-1 bg-background" value={test.note} maxLength={200} placeholder="Ghi chú, ví dụ: test biên" aria-label="Ghi chú" onChange={(e) => onChange({ note: e.target.value })} />
        <Button type="button" variant="outline" className="text-destructive hover:text-destructive" disabled={!canDelete} onClick={onDelete}>
          <Trash2 />Xoá
        </Button>
      </div>
    </div>
  );
}
