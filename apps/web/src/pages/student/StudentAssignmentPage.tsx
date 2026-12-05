import { formatInput, mergeSubmission, starterFor, type AssignmentDetail, type Language, type RunResult, type SubmissionListItem } from "@code-arena/shared";
import { CircleAlert, Loader2, Lock, Play, RotateCcw, Send, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { CodeEditor } from "@/components/CodeEditor";
import { CodeTestTable, CompileErrorBox } from "@/components/CodeTestResults";
import { Markdown } from "@/components/Markdown";
import { SubmissionStatusBadge } from "@/components/VerdictBadge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LanguageBadges } from "@/components/LanguageBadges";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError, errorMessage } from "@/lib/api";
import { LANGUAGE_LABEL } from "@/lib/teacherApi";
import { formatDeadline, getAssignment, listSubmissions, runSamples, submitCode } from "@/lib/studentApi";
import { acceptFor, readSourceFile } from "@/lib/sourceFile";
import { ensureNonEmptyRegions, fitIntoTemplate } from "@/lib/starterRegions";

/** Readable message for run/submit errors; the API's invalid_starter_regions carries a message for the student. */
function submitErrorText(e: unknown): string {
  const body = e instanceof ApiError ? (e.body as { error?: string; message?: string } | null) : null;
  if (body?.error === "invalid_starter_regions")
    return body.message ?? "Phần code bị khoá của giáo viên đã bị thay đổi. Hãy bấm \"Khôi phục khung code\".";
  return errorMessage(e);
}

export function StudentAssignmentPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [a, setA] = useState<AssignmentDetail | null>(null);
  const [history, setHistory] = useState<SubmissionListItem[]>([]);
  const [language, setLanguage] = useState<Language | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState<"run" | "submit" | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const draftKey = (lang: string) => `code-arena:draft:${id}:${lang}`;
  const LAST_KEY = `code-arena:lang:${id}`;

  /** Starting code for a language: the teacher's template (with editable regions) or the generated one. */
  function starterCode(detail: AssignmentDetail, lang: Language): string {
    return detail.signature ? starterFor(detail.signature, lang, detail.starterCode) : (detail.starterCode[lang] ?? "");
  }

  /**
   * Initial code for a language: that language's draft, or the starter code if none. A draft that no longer fits the
   * teacher's template (the template was changed since) is discarded.
   */
  function initialCode(detail: AssignmentDetail, lang: Language): string {
    const draft = localStorage.getItem(draftKey(lang));
    const template = detail.starterCode[lang];
    if (draft !== null) {
      if (template === undefined || mergeSubmission(template, draft).ok) return draft;
      localStorage.removeItem(draftKey(lang));
      toast.info("Khung code đã được giáo viên cập nhật, đã tải lại.");
    }
    return starterCode(detail, lang);
  }

  useEffect(() => {
    let cancelled = false;
    setA(null);
    setCode(null);
    setLanguage(null);
    setResult(null);
    (async () => {
      try {
        const [detail, subs] = await Promise.all([getAssignment(id), listSubmissions(id).catch(() => [])]);
        if (cancelled) return;
        const saved = localStorage.getItem(LAST_KEY) as Language | null;
        const lang = saved && detail.languages.includes(saved) ? saved : detail.languages[0]!;
        setA(detail);
        setHistory(subs);
        setLanguage(lang);
        setCode(initialCode(detail, lang));
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const onChange = useCallback(
    (v: string) => {
      setCode(v);
      if (!language) return;
      const key = draftKey(language);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => localStorage.setItem(key, v), 500);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, language],
  );

  function switchLanguage(next: Language) {
    if (!a || !language || next === language) return;
    window.clearTimeout(timer.current);
    // Save the draft for the current language (even if unedited, the template code is kept).
    localStorage.setItem(draftKey(language), code ?? "");
    localStorage.setItem(LAST_KEY, next);
    setLanguage(next);
    setCode(initialCode(a, next));
    setResult(null);
  }

  /** Loads an uploaded .py/.cpp file into the editor (switching language if needed); the student then runs/submits as usual. */
  async function loadFile(file: File) {
    if (!a || !language) return;
    const r = await readSourceFile(file, a.languages);
    if (!r.ok) return void toast.error(r.message);
    // With a teacher template the file must keep the locked code (or, for a single region, is put inside it).
    let newCode = r.code;
    let wrapped = false;
    const template = a.starterCode[r.language];
    if (template !== undefined) {
      const fit = fitIntoTemplate(template, r.code);
      if (!fit.ok) return void toast.error(`Không nạp được ${file.name}: ${fit.error}`);
      newCode = fit.code;
      wrapped = fit.wrapped;
    }
    const current = code ?? "";
    const starter = starterCode(a, language);
    const untouched = !current.trim() || current === starter || current === ensureNonEmptyRegions(starter);
    if (!untouched && !window.confirm(`Thay code trong trình soạn thảo bằng nội dung file ${file.name}?`)) return;
    window.clearTimeout(timer.current);
    if (r.language !== language) {
      localStorage.setItem(draftKey(language), current);
      localStorage.setItem(LAST_KEY, r.language);
      setLanguage(r.language);
    }
    localStorage.setItem(draftKey(r.language), newCode);
    setCode(newCode);
    setResult(null);
    toast.success(
      wrapped
        ? `Đã đặt nội dung ${file.name} vào vùng được sửa của khung code. Kiểm tra lại rồi bấm "Chạy thử" hoặc "Nộp bài".`
        : `Đã nạp ${file.name}. Bấm "Chạy thử" hoặc "Nộp bài" như bình thường.`,
    );
  }

  /** Puts the starter code (teacher template or generated) back into the editor. */
  function resetToStarter() {
    if (!a || !language) return;
    window.clearTimeout(timer.current);
    const starter = starterCode(a, language);
    localStorage.setItem(draftKey(language), starter);
    setCode(starter);
    setResult(null);
    toast.success("Đã khôi phục khung code.");
  }

  /** Client-side check that the locked parts of a teacher template are intact; shows the error if not. */
  function regionsOk(src: string): boolean {
    const template = a && language ? a.starterCode[language] : undefined;
    if (template === undefined) return true;
    const m = mergeSubmission(template, src);
    if (!m.ok) toast.error(`${m.error}`, { description: 'Bấm "Khôi phục khung code" để tải lại khung của giáo viên.' });
    return m.ok;
  }

  if (error)
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!a || code === null || !language)
    return (
      <div className="grid gap-4">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-8 w-80" />
        <div className="grid gap-5 xl:grid-cols-2">
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
        </div>
      </div>
    );

  const d = formatDeadline(a.deadlineAt);
  const hasTemplate = a.starterCode[language] !== undefined;
  const samples = a.testCases.filter((t) => t.isSample);

  async function run() {
    if (!a || !language || !code?.trim()) return void toast.error("Chưa có code để chạy.");
    if (!regionsOk(code)) return;
    setBusy("run");
    try {
      setResult(await runSamples(a.id, language, code));
    } catch (e) {
      if (e instanceof ApiError && (e.body as { error?: string } | null)?.error === "no_sample_tests")
        toast.error("Bài này chưa có test mẫu để chạy thử.");
      else if (e instanceof ApiError && e.status === 502)
        toast.error(`Lỗi hệ thống chấm: ${(e.body as { message?: string } | null)?.message ?? ""}`);
      else toast.error(submitErrorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function submit() {
    if (!a || !language || !code?.trim()) return void toast.error("Chưa có code để nộp.");
    if (!regionsOk(code)) return;
    setBusy("submit");
    try {
      const { id: sid } = await submitCode(a.id, language, code);
      window.clearTimeout(timer.current);
      localStorage.setItem(draftKey(language), code);
      navigate(`/submissions/${sid}`);
    } catch (e) {
      if (e instanceof ApiError && (e.body as { error?: string } | null)?.error === "deadline_passed")
        toast.error("Đã quá hạn nộp bài.");
      else toast.error(submitErrorText(e));
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild><Link to="/">Danh sách bài tập</Link></BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem><BreadcrumbPage>{a.code}</BreadcrumbPage></BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
        <h2 className="text-xl font-semibold">
          <span className="mr-2 font-mono text-base text-muted-foreground">{a.code}</span>
          {a.title}
        </h2>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <div className="grid gap-4">
          <Card>
            <CardContent className="grid gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <LanguageBadges languages={a.languages} />
                <Badge variant="outline">Thời gian: {a.timeLimitMs} ms</Badge>
                <Badge variant="outline">Bộ nhớ: {a.memoryLimitMb} MB</Badge>
                {d.past ? <Badge variant="destructive">Đã hết hạn</Badge> : <Badge variant="outline">Hạn nộp: {d.text}</Badge>}
              </div>
              <Markdown>{a.statementMd}</Markdown>
              {(samples.length > 0 || a.hiddenTestCount > 0) && (
                <div className="grid gap-3">
                  <h3 className="text-sm font-semibold">Ví dụ</h3>
                  {samples.map((t, i) => (
                    <div key={t.id} className="grid gap-1.5">
                      <div className="text-sm font-medium">
                        Ví dụ {i + 1}
                        {t.note ? <span className="font-normal text-muted-foreground"> — {t.note}</span> : null}
                      </div>
                      <div className="grid gap-1 rounded-md bg-muted p-3 font-mono text-xs">
                        <div className="whitespace-pre-wrap break-all"><b>Input:</b>  {a.signature ? formatInput(a.signature, t.input) : t.input}</div>
                        <div className="whitespace-pre-wrap break-all"><b>Output:</b> {t.expectedOutput}</div>
                      </div>
                    </div>
                  ))}
                  {a.hiddenTestCount > 0 && <p className="text-sm text-muted-foreground">+ {a.hiddenTestCount} test ẩn</p>}
                </div>
              )}
            </CardContent>
          </Card>
          {a.rubric.length > 0 && (
            <Card>
              <CardHeader><CardTitle>Tiêu chí chấm</CardTitle></CardHeader>
              <CardContent>
                <ul className="grid gap-3 text-sm">
                  {a.rubric.map((c) => (
                    <li key={c.id} className="flex justify-between gap-4">
                      <span>
                        <b>{c.name}</b>
                        {c.description && <span className="block text-muted-foreground">{c.description}</span>}
                        {c.levels.length > 0 && (
                          <ul className="mt-1 list-none pl-0 text-xs text-muted-foreground">
                            {c.levels.map((l) => <li key={l.points}>{l.points}đ — {l.description}</li>)}
                          </ul>
                        )}
                      </span>
                      <Badge variant="secondary" className="h-fit whitespace-nowrap">{c.maxPoints} điểm</Badge>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="grid gap-4">
          <Card>
            <CardHeader><CardTitle>Bài làm</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">Ngôn ngữ</span>
                <Select value={language} onValueChange={(v) => switchLanguage(v as Language)}>
                  <SelectTrigger className="w-32" aria-label="Ngôn ngữ"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {a.languages.map((l) => <SelectItem key={l} value={l}>{l === "cpp" ? "C++" : "Python"}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button variant="outline" size="sm" className="ml-auto" disabled={busy !== null} onClick={() => setResetOpen(true)}>
                  <RotateCcw />
                  Khôi phục khung code
                </Button>
                <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => fileInput.current?.click()}>
                  <Upload />
                  Tải file lên
                </Button>
                <input
                  ref={fileInput}
                  type="file"
                  className="hidden"
                  accept={acceptFor(a.languages)}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void loadFile(f);
                  }}
                />
              </div>
              <div
                className={dragging ? "rounded-md ring-2 ring-primary ring-offset-2" : undefined}
                // Capture phase: file drags are handled here before Monaco sees them (it would otherwise insert the file
                // or let the browser open it). Text dragged inside the editor isn't "Files" and goes to Monaco as usual.
                onDragEnterCapture={(e) => {
                  if (!e.dataTransfer.types.includes("Files")) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setDragging(true);
                }}
                onDragOverCapture={(e) => {
                  if (!e.dataTransfer.types.includes("Files")) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "copy";
                  setDragging(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
                }}
                onDropCapture={(e) => {
                  if (!e.dataTransfer.types.includes("Files")) return;
                  e.preventDefault();
                  e.stopPropagation();
                  setDragging(false);
                  const f = e.dataTransfer.files[0];
                  if (f) void loadFile(f);
                }}
              >
                <CodeEditor value={code} onChange={onChange} language={language} lockedRegions={hasTemplate} />
              </div>
              {hasTemplate && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Lock className="size-3.5 shrink-0" />
                  <span>
                    <span className="mr-1 inline-block h-3 w-5 rounded-sm border bg-slate-500/15 align-middle" />
                    Nền xám là code của giáo viên, chỉ sửa trong vùng trắng.
                  </span>
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Có thể gõ trực tiếp hoặc tải lên / kéo thả 1 file {acceptFor(a.languages)}.{" "}
                {hasTemplate ? "File tải lên phải giữ nguyên code của giáo viên (hoặc chỉ chứa phần code của bạn nếu khung có một vùng sửa)." : "Chỉ viết hàm theo đề, không cần hàm main."}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" disabled={busy !== null} onClick={run}>
                  {busy === "run" ? <Loader2 className="animate-spin" /> : <Play />}
                  {busy === "run" ? "Đang chạy…" : "Chạy thử (test mẫu)"}
                </Button>
                <Button disabled={busy !== null || d.past} onClick={() => regionsOk(code) && setConfirmOpen(true)}>
                  {busy === "submit" ? <Loader2 className="animate-spin" /> : <Send />}
                  {busy === "submit" ? "Đang nộp…" : "Nộp bài"}
                </Button>
                {d.past && <span className="text-sm text-destructive">Đã hết hạn nộp</span>}
              </div>
              {result && (
                <div className="grid gap-2">
                  <h3 className="font-semibold">Kết quả chạy thử</h3>
                  {result.compileError ? <CompileErrorBox text={result.compileError} /> : <CodeTestTable tests={result.tests} signature={a.signature ?? undefined} />}
                </div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Lịch sử nộp bài</CardTitle></CardHeader>
            <CardContent>
              {history.length === 0 ? (
                <p className="text-sm text-muted-foreground">Bạn chưa nộp bài nào.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Thời gian nộp</TableHead>
                      <TableHead>Ngôn ngữ</TableHead>
                      <TableHead>Đạt</TableHead>
                      <TableHead className="text-right">Kết quả</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {history.map((s) => (
                      <TableRow key={s.id} className="cursor-pointer" onClick={() => navigate(`/submissions/${s.id}`)}>
                        <TableCell>
                          <Link to={`/submissions/${s.id}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                            {new Date(s.createdAt).toLocaleString("vi-VN")}
                          </Link>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{LANGUAGE_LABEL[s.language]}</TableCell>
                        <TableCell className="text-muted-foreground">{s.passed}/{s.total}</TableCell>
                        <TableCell className="text-right">
                          <SubmissionStatusBadge status={s.status} verdict={s.verdict} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Nộp bài?</AlertDialogTitle>
            <AlertDialogDescription>Bài nộp mới nhất sẽ được dùng để chấm.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Hủy</AlertDialogCancel>
            <AlertDialogAction onClick={submit}>Nộp bài</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={resetOpen} onOpenChange={setResetOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Khôi phục khung code?</AlertDialogTitle>
            <AlertDialogDescription>
              Code hiện tại ({language === "cpp" ? "C++" : "Python"}) sẽ bị thay bằng khung code ban đầu của bài. Không thể hoàn tác.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Hủy</AlertDialogCancel>
            <AlertDialogAction onClick={resetToStarter}>Khôi phục</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
