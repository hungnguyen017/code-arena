import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { RUBRIC_TOTAL, assignmentInputSchema, type AssignmentDetail, type FunctionSignature, type Language, type StarterCode } from "@code-arena/shared";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { ApiError, errorMessage } from "../../lib/api";
import { DEFAULT_SIGNATURE, SignatureEditor } from "../../components/signature/SignatureEditor";
import { TestCaseEditor, splitInput, testInput, type TestRow } from "../../components/signature/TestCaseEditor";
import { StarterCodeEditor, starterIssues } from "../../components/teacher/StarterCodeEditor";
import { createAssignment, getAssignment, updateAssignment } from "../../lib/teacherApi";

type LevelRow = { key: number; points: string; description: string };
type CritRow = { key: number; id?: string; critKey: string; name: string; description: string; maxPoints: string; levels: LevelRow[] };

let seq = 1;
const newTest = (isSample = false): TestRow => ({ key: seq++, args: [], expectedOutput: "", raw: false, rawInput: "[]", isSample, note: "" });
const newCrit = (critKey = "", name = "", description = "", maxPoints = "1"): CritRow => ({
  key: seq++, critKey, name, description, maxPoints, levels: [],
});

/** Validation hints for one criterion's levels. */
function levelHints(c: CritRow): string[] {
  const max = Number(c.maxPoints);
  const out: string[] = [];
  const seen = new Set<number>();
  let dup = false;
  for (const l of c.levels) {
    const p = Number(l.points);
    if (l.points.trim() === "" || Number.isNaN(p)) continue;
    if (max > 0 && p > max) out.push(`Mức ${p} vượt điểm tối đa (${max}).`);
    if (seen.has(p)) dup = true;
    seen.add(p);
  }
  if (dup) out.push("Có hai mức trùng số điểm.");
  return out;
}
const defaultRubric = () => [
  newCrit("correctness", "Đúng đắn", "Chương trình cho kết quả đúng trên các test.", "5"),
  newCrit("algorithm", "Tối ưu thuật toán", "Độ phức tạp và cách chọn thuật toán hợp lý.", "3"),
  newCrit("style", "Phong cách code", "Đặt tên, bố cục, dễ đọc, chú thích hợp lý.", "2"),
];

/** ISO -> value for datetime-local input (local time). */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** datetime-local -> ISO with timezone offset. */
function toIsoOffset(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const [, y, mo, da, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const d = new Date(y, mo - 1, da, h, mi);
  const off = -d.getTimezoneOffset();
  const p = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const sign = off >= 0 ? "+" : "-";
  return `${local.slice(0, 16)}:00${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
}

export function AssignmentEditorPage() {
  const { id } = useParams();
  const editing = !!id;
  const navigate = useNavigate();

  const [loading, setLoading] = useState(editing);
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [languages, setLanguages] = useState<Language[]>(["python", "cpp"]);
  const [statementMd, setStatementMd] = useState("");
  const [referenceSolution, setReferenceSolution] = useState("");
  const [timeLimitMs, setTimeLimitMs] = useState("2000");
  const [memoryLimitMb, setMemoryLimitMb] = useState("256");
  const [deadline, setDeadline] = useState("");
  const [signature, setSignature] = useState<FunctionSignature>(DEFAULT_SIGNATURE);
  const [tests, setTests] = useState<TestRow[]>(() => [newTest()]);
  const [rubric, setRubric] = useState<CritRow[]>(defaultRubric);
  const [starterCode, setStarterCode] = useState<StarterCode>({});
  const [issues, setIssues] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    getAssignment(id).then(
      (a: AssignmentDetail) => {
        setCode(a.code); setTitle(a.title); setLanguages(a.languages); setStatementMd(a.statementMd);
        setReferenceSolution(a.referenceSolution ?? "");
        setTimeLimitMs(String(a.timeLimitMs)); setMemoryLimitMb(String(a.memoryLimitMb));
        setDeadline(toLocalInput(a.deadlineAt));
        const sig = a.signature ?? DEFAULT_SIGNATURE;
        setSignature(sig);
        setStarterCode(a.starterCode ?? {});
        setTests(a.testCases.map((t) => ({
          key: seq++, id: t.id, ...splitInput(t.input), expectedOutput: t.expectedOutput, isSample: t.isSample, note: t.note ?? "",
        })));
        setRubric(a.rubric.map((c) => ({
          key: seq++, id: c.id, critKey: c.key, name: c.name, description: c.description, maxPoints: String(c.maxPoints),
          levels: c.levels.map((l) => ({ key: seq++, points: String(l.points), description: l.description })),
        })));
        setLoading(false);
      },
      (e) => { setIssues([errorMessage(e)]); setLoading(false); },
    );
  }, [id]);

  const patchTest = (key: number, p: Partial<TestRow>) => setTests((l) => l.map((t) => (t.key === key ? { ...t, ...p } : t)));
  const patchCrit = (key: number, p: Partial<CritRow>) => setRubric((l) => l.map((c) => (c.key === key ? { ...c, ...p } : c)));

  const patchLevel = (ck: number, lk: number, p: Partial<LevelRow>) =>
    patchCrit(ck, { levels: (rubric.find((c) => c.key === ck)?.levels ?? []).map((l) => (l.key === lk ? { ...l, ...p } : l)) });

  const total = rubric.reduce((s, c) => s + (Number(c.maxPoints) || 0), 0);
  const totalOk = Math.abs(total - RUBRIC_TOTAL) < 1e-6;
  const sampleCount = tests.filter((t) => t.isSample).length;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const starter: StarterCode = {};
    for (const l of languages) if (starterCode[l] !== undefined) starter[l] = starterCode[l];
    const sIssues = starterIssues(languages, starter);
    if (sIssues.length) { setIssues(sIssues); return; }
    const parsed = assignmentInputSchema.safeParse({
      code: code.trim(),
      title: title.trim(),
      statementMd,
      languages,
      referenceSolution: referenceSolution.trim() ? referenceSolution : null,
      timeLimitMs: Number(timeLimitMs),
      memoryLimitMb: Number(memoryLimitMb),
      deadlineAt: toIsoOffset(deadline),
      signature,
      starterCode: starter,
      testCases: tests.map((t) => ({
        ...(t.id ? { id: t.id } : {}),
        input: testInput(t, signature.params.length), expectedOutput: t.expectedOutput, isSample: t.isSample, note: t.note.trim() || null,
      })),
      rubric: rubric.map((c) => ({
        ...(c.id ? { id: c.id } : {}),
        key: c.critKey.trim(), name: c.name.trim(), description: c.description, maxPoints: Number(c.maxPoints),
        levels: c.levels
          .map((l) => ({ points: Number(l.points), description: l.description.trim() }))
          .sort((a, b) => a.points - b.points),
      })),
    });
    if (!parsed.success) {
      setIssues(parsed.error.issues.map((i) => `${i.path.join(".") || "(chung)"}: ${i.message}`));
      return;
    }
    setIssues([]);
    setSaving(true);
    try {
      const saved = id ? await updateAssignment(id, parsed.data) : await createAssignment(parsed.data);
      toast.success("Đã lưu bài tập");
      navigate(`/assignments/${saved.id}`);
    } catch (err) {
      if (err instanceof ApiError && (err.body as { error?: string } | null)?.error === "code_taken") {
        setIssues(["code: Mã bài đã được dùng, hãy chọn mã khác"]);
      } else setIssues([errorMessage(err)]);
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const mono = "font-mono text-[13px]";

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold tracking-tight">{editing ? "Sửa bài tập" : "Tạo bài tập"}</h2>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => navigate(id ? `/assignments/${id}` : "/")}>Huỷ</Button>
          <Button type="submit" disabled={saving}>{saving ? "Đang lưu..." : "Lưu"}</Button>
        </div>
      </div>

      {issues.length > 0 && (
        <Alert variant="destructive">
          <AlertTitle>Không lưu được</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4.5">{issues.map((m, i) => <li key={i}>{m}</li>)}</ul>
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader><CardTitle>Thông tin chung</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-3">
            <div className="flex w-40 flex-col gap-2">
              <Label htmlFor="code">Mã bài</Label>
              <Input id="code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={20} placeholder="BT01" />
            </div>
            <div className="flex min-w-60 flex-1 flex-col gap-2">
              <Label htmlFor="title">Tiêu đề</Label>
              <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
            </div>
            <div className="flex flex-col gap-2">
              <Label>Ngôn ngữ cho phép</Label>
              <div className="flex h-9 items-center gap-4">
                {(["python", "cpp"] as const).map((l) => (
                  <div key={l} className="flex items-center gap-2">
                    <Checkbox
                      id={`lang-${l}`}
                      checked={languages.includes(l)}
                      onCheckedChange={(c) => setLanguages((cur) => {
                        const next = c === true ? [...cur.filter((x) => x !== l), l] : cur.filter((x) => x !== l);
                        return next.length === 0 ? cur : (["python", "cpp"] as const).filter((x) => next.includes(x));
                      })}
                    />
                    <Label htmlFor={`lang-${l}`} className="font-normal">{l === "cpp" ? "C++" : "Python"}</Label>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="statement">Đề bài (Markdown)</Label>
            <Textarea id="statement" className="min-h-70" value={statementMd} onChange={(e) => setStatementMd(e.target.value)} />
            <p className="text-sm text-muted-foreground">Chỉ mô tả bài toán và ràng buộc — không đưa code/chữ ký hàm vào đề. Ví dụ được lấy tự động từ các test mẫu.</p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="reference">Lời giải mẫu (tuỳ chọn)</Label>
            <Textarea id="reference" className={mono} placeholder="Dán lời giải mẫu (Python hoặc C++) vào đây" rows={8} value={referenceSolution} onChange={(e) => setReferenceSolution(e.target.value)} spellCheck={false} />
            <p className="text-sm text-muted-foreground">Dùng để phát hiện AI lộ đáp án — SV không thấy.</p>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor="tl">Time limit (ms)</Label>
              <Input id="tl" type="number" min={100} max={30000} value={timeLimitMs} onChange={(e) => setTimeLimitMs(e.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="ml">Memory limit (MB)</Label>
              <Input id="ml" type="number" min={16} max={512} value={memoryLimitMb} onChange={(e) => setMemoryLimitMb(e.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="deadline">Hạn nộp (để trống = không hạn)</Label>
              <Input id="deadline" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            </div>
          </div>
        </CardContent>
      </Card>

      <SignatureEditor value={signature} languages={languages} onChange={setSignature} />

      <StarterCodeEditor signature={signature} languages={languages} value={starterCode} onChange={setStarterCode} />

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <CardTitle>Test case</CardTitle>
            <span className="text-sm text-muted-foreground">{tests.length} test: {sampleCount} mẫu, {tests.length - sampleCount} ẩn</span>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {tests.map((t, i) => (
            <TestCaseEditor
              key={t.key}
              index={i}
              test={t}
              sig={signature}
              canDelete={tests.length > 1}
              onChange={(p) => patchTest(t.key, p)}
              onDelete={() => setTests((l) => l.filter((x) => x.key !== t.key))}
            />
          ))}
          <div>
            <Button type="button" variant="outline" onClick={() => setTests((l) => [...l, newTest()])}><Plus />Thêm test</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <CardTitle>Rubric</CardTitle>
            <span className={`font-semibold${totalOk ? "" : " text-destructive"}`}>Tổng: {Math.round(total * 1000) / 1000} / {RUBRIC_TOTAL}</span>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {rubric.map((c) => (
            <div className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-3" key={c.key}>
              <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[160px_1fr_110px_auto]">
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`key-${c.key}`}>Key</Label>
                  <Input id={`key-${c.key}`} className={`${mono} bg-background`} value={c.critKey} placeholder="correctness" onChange={(e) => patchCrit(c.key, { critKey: e.target.value })} />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`name-${c.key}`}>Tên</Label>
                  <Input id={`name-${c.key}`} className="bg-background" value={c.name} maxLength={100} onChange={(e) => patchCrit(c.key, { name: e.target.value })} />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`pts-${c.key}`}>Điểm tối đa</Label>
                  <Input id={`pts-${c.key}`} className="bg-background" type="number" min={0.5} max={10} step={0.5} value={c.maxPoints} onChange={(e) => patchCrit(c.key, { maxPoints: e.target.value })} />
                </div>
                <Button type="button" variant="outline" className="text-destructive hover:text-destructive" disabled={rubric.length <= 1} onClick={() => setRubric((l) => l.filter((x) => x.key !== c.key))}>
                  <Trash2 />Xoá
                </Button>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={`desc-${c.key}`}>Mô tả</Label>
                <Input id={`desc-${c.key}`} className="bg-background" value={c.description} maxLength={1000} onChange={(e) => patchCrit(c.key, { description: e.target.value })} />
              </div>
              <details className="rounded-md border bg-background px-3 py-2" open={c.levels.length > 0}>
                <summary className="cursor-pointer text-sm font-medium">Mô tả mức điểm{c.levels.length > 0 && ` (${c.levels.length})`}</summary>
                <div className="mt-2 flex flex-col gap-2">
                  <p className="text-sm text-muted-foreground">Chỉ để tham khảo cho SV, giáo viên và AI; điểm vẫn nhập tự do.</p>
                  {c.levels.map((l) => (
                    <div className="grid grid-cols-[90px_1fr_auto] items-center gap-2" key={l.key}>
                      <Input aria-label="Điểm" type="number" min={0} max={10} step={0.5} placeholder="Điểm" value={l.points} onChange={(e) => patchLevel(c.key, l.key, { points: e.target.value })} />
                      <Input aria-label="Mô tả mức" placeholder="Mô tả mức điểm này" maxLength={500} value={l.description} onChange={(e) => patchLevel(c.key, l.key, { description: e.target.value })} />
                      <Button type="button" variant="ghost" size="icon" aria-label="Xoá mức" className="text-destructive hover:text-destructive" onClick={() => patchCrit(c.key, { levels: c.levels.filter((x) => x.key !== l.key) })}><Trash2 /></Button>
                    </div>
                  ))}
                  {levelHints(c).map((h) => <p key={h} className="text-sm text-destructive">{h}</p>)}
                  <div>
                    <Button type="button" variant="outline" size="sm" disabled={c.levels.length >= 10} onClick={() => patchCrit(c.key, { levels: [...c.levels, { key: seq++, points: "", description: "" }] })}><Plus />Thêm mức</Button>
                  </div>
                </div>
              </details>
            </div>
          ))}
          <div>
            <Button type="button" variant="outline" onClick={() => setRubric((l) => [...l, newCrit()])}><Plus />Thêm tiêu chí</Button>
          </div>
        </CardContent>
      </Card>
    </form>
  );
}
