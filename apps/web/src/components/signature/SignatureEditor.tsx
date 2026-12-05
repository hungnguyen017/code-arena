import { VALUE_TYPE_LABEL, functionSignatureSchema, templateFor, valueTypeSchema, type FunctionSignature, type Language, type ValueType } from "@code-arena/shared";
import { ArrowDown, ArrowUp, Info, Plus, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const DEFAULT_SIGNATURE: FunctionSignature = {
  functionName: "solve",
  params: [
    { name: "a", type: "int" },
    { name: "b", type: "int" },
  ],
  returnType: "int",
};

function TypeSelect({ value, onChange, id, label }: { value: ValueType; onChange: (v: ValueType) => void; id?: string; label: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as ValueType)}>
      <SelectTrigger id={id} aria-label={label} className="w-full bg-background">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {valueTypeSchema.options.map((t) => (
          <SelectItem key={t} value={t}>{VALUE_TYPE_LABEL[t]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Card for declaring the function signature students must write. */
export function SignatureEditor({
  value, languages, onChange,
}: {
  value: FunctionSignature;
  languages: Language[];
  onChange: (s: FunctionSignature) => void;
}) {
  const set = (p: Partial<FunctionSignature>) => onChange({ ...value, ...p });
  const setParam = (i: number, p: Partial<FunctionSignature["params"][number]>) =>
    set({ params: value.params.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const move = (i: number, d: -1 | 1) => {
    const ps = [...value.params];
    const [x] = ps.splice(i, 1);
    ps.splice(i + d, 0, x!);
    set({ params: ps });
  };
  const addParam = () => {
    const used = new Set(value.params.map((p) => p.name));
    let n = 0;
    let name = "x";
    while (used.has(name)) name = `x${++n}`;
    set({ params: [...value.params, { name, type: "int" }] });
  };
  const mono = "font-mono text-[13px] bg-background";

  return (
    <Card>
      <CardHeader><CardTitle>Hàm sinh viên cần viết</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Alert>
          <Info />
          <AlertDescription>
            Sinh viên chỉ viết hàm — không đọc input, không in kết quả. Hệ thống tự gọi hàm với từng test và so sánh giá trị trả về.
          </AlertDescription>
        </Alert>
        <div className="flex flex-col gap-2 sm:max-w-xs">
          <Label htmlFor="fn-name">Tên hàm</Label>
          <Input id="fn-name" className={mono} value={value.functionName} maxLength={50} spellCheck={false} onChange={(e) => set({ functionName: e.target.value })} />
        </div>
        <div className="flex flex-col gap-2">
          <Label>Tham số</Label>
          {value.params.length === 0 && <p className="text-sm text-muted-foreground">Hàm không có tham số.</p>}
          {value.params.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[180px_minmax(0,1fr)_auto]">
              <Input className={mono} value={p.name} maxLength={50} spellCheck={false} aria-label={`Tên tham số ${i + 1}`} placeholder="tên" onChange={(e) => setParam(i, { name: e.target.value })} />
              <div className="col-span-2 sm:col-span-1 sm:order-none order-last">
                <TypeSelect value={p.type} label={`Kiểu tham số ${i + 1}`} onChange={(t) => setParam(i, { type: t })} />
              </div>
              <div className="flex gap-1">
                <Button type="button" variant="outline" size="icon" aria-label="Lên" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                <Button type="button" variant="outline" size="icon" aria-label="Xuống" disabled={i === value.params.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                <Button type="button" variant="outline" size="icon" aria-label="Xoá tham số" className="text-destructive hover:text-destructive" onClick={() => set({ params: value.params.filter((_, j) => j !== i) })}><Trash2 /></Button>
              </div>
            </div>
          ))}
          <div>
            <Button type="button" variant="outline" disabled={value.params.length >= 8} onClick={addParam}><Plus />Thêm tham số</Button>
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:max-w-sm">
          <Label htmlFor="fn-ret">Kiểu trả về</Label>
          <TypeSelect id="fn-ret" value={value.returnType} label="Kiểu trả về" onChange={(t) => set({ returnType: t })} />
        </div>
        {languages.length > 0 && (
          <div className="flex flex-col gap-2">
            <Label>Code khung sinh viên thấy (tự sinh từ chữ ký)</Label>
            <Tabs defaultValue={languages[0]} key={languages.join(",")}>
              <TabsList>
                {languages.map((l) => <TabsTrigger key={l} value={l}>{l === "cpp" ? "C++" : "Python"}</TabsTrigger>)}
              </TabsList>
              {languages.map((l) => (
                <TabsContent key={l} value={l}>
                  <pre className="overflow-auto rounded-md bg-muted p-3 font-mono text-[13px]">{functionSignatureSchema.safeParse(value).success ? templateFor(value, l) : "(chữ ký chưa hợp lệ)"}</pre>
                </TabsContent>
              ))}
            </Tabs>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
