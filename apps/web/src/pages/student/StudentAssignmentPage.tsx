import { formatCall, signatureLine, templateFor, type AssignmentDetail, type RunResult, type SubmissionListItem } from "@code-arena/shared";
import { CircleAlert, Loader2, Play, Send } from "lucide-react";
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
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ApiError, errorMessage } from "@/lib/api";
import { formatDeadline, getAssignment, getSubmission, listSubmissions, runSamples, submitCode } from "@/lib/studentApi";

const mono = "overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-mono text-xs";

export function StudentAssignmentPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [a, setA] = useState<AssignmentDetail | null>(null);
  const [history, setHistory] = useState<SubmissionListItem[]>([]);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState<"run" | "submit" | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const draftKey = `code-arena:draft:${id}`;

  useEffect(() => {
    let cancelled = false;
    setA(null);
    setCode(null);
    setResult(null);
    (async () => {
      try {
        const [detail, subs] = await Promise.all([getAssignment(id), listSubmissions(id).catch(() => [])]);
        if (cancelled) return;
        setA(detail);
        setHistory(subs);
        const draft = localStorage.getItem(draftKey);
        if (draft !== null) return setCode(draft);
        if (subs[0]) {
          const s = await getSubmission(subs[0].id).catch(() => null);
          if (cancelled) return;
          if (s) return setCode(s.sourceCode);
        }
        setCode(detail.templateCode || (detail.signature ? templateFor(detail.signature, detail.language) : ""));
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, draftKey]);

  const onChange = useCallback(
    (v: string) => {
      setCode(v);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => localStorage.setItem(draftKey, v), 500);
    },
    [draftKey],
  );

  if (error)
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!a || code === null)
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
  const samples = a.testCases.filter((t) => t.isSample);

  async function run() {
    if (!a || !code?.trim()) return void toast.error("Chưa có code để chạy.");
    setBusy("run");
    try {
      setResult(await runSamples(a.id, code));
    } catch (e) {
      if (e instanceof ApiError && (e.body as { error?: string } | null)?.error === "no_sample_tests")
        toast.error("Bài này chưa có test mẫu để chạy thử.");
      else if (e instanceof ApiError && e.status === 502)
        toast.error(`Lỗi hệ thống chấm: ${(e.body as { message?: string } | null)?.message ?? ""}`);
      else toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function submit() {
    if (!a || !code?.trim()) return void toast.error("Chưa có code để nộp.");
    setBusy("submit");
    try {
      const { id: sid } = await submitCode(a.id, code);
      window.clearTimeout(timer.current);
      localStorage.setItem(draftKey, code);
      navigate(`/submissions/${sid}`);
    } catch (e) {
      if (e instanceof ApiError && (e.body as { error?: string } | null)?.error === "deadline_passed")
        toast.error("Đã quá hạn nộp bài.");
      else toast.error(errorMessage(e));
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
                <Badge variant="secondary">{a.language === "cpp" ? "C++" : "Python"}</Badge>
                <Badge variant="outline">Thời gian: {a.timeLimitMs} ms</Badge>
                <Badge variant="outline">Bộ nhớ: {a.memoryLimitMb} MB</Badge>
                {d.past ? <Badge variant="destructive">Đã hết hạn</Badge> : <Badge variant="outline">Hạn nộp: {d.text}</Badge>}
              </div>
              {a.signature && (
                <div className="grid gap-1.5">
                  <h3 className="text-sm font-semibold">Hàm cần viết</h3>
                  <pre className={mono}>{signatureLine(a.signature, a.language)}</pre>
                  <p className="text-sm text-muted-foreground">Chỉ cần viết hàm, không cần đọc input hay in kết quả.</p>
                </div>
              )}
              <Separator />
              <Markdown>{a.statementMd}</Markdown>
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
                      </span>
                      <Badge variant="secondary" className="h-fit whitespace-nowrap">{c.maxPoints} điểm</Badge>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader><CardTitle>Test mẫu</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              {samples.length === 0 && <p className="text-sm text-muted-foreground">Không có test mẫu.</p>}
              {samples.map((t, i) => (
                <div key={t.id}>
                  <div className="mb-1 text-xs font-medium text-muted-foreground">
                    Ví dụ {i + 1}
                    {t.note ? ` — ${t.note}` : ""}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <pre className={`${mono} min-w-0 max-w-full`}>{a.signature ? formatCall(a.signature, t.input) : t.input}</pre>
                    <span className="text-muted-foreground">→</span>
                    <pre className={mono}>{t.expectedOutput}</pre>
                  </div>
                </div>
              ))}
              {a.hiddenTestCount > 0 && <p className="text-sm text-muted-foreground">+ {a.hiddenTestCount} test ẩn</p>}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4">
          <Card>
            <CardHeader><CardTitle>Bài làm</CardTitle></CardHeader>
            <CardContent className="grid gap-3">
              <CodeEditor value={code} onChange={onChange} language={a.language} />
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" disabled={busy !== null} onClick={run}>
                  {busy === "run" ? <Loader2 className="animate-spin" /> : <Play />}
                  {busy === "run" ? "Đang chạy…" : "Chạy thử (test mẫu)"}
                </Button>
                <Button disabled={busy !== null || d.past} onClick={() => setConfirmOpen(true)}>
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
    </div>
  );
}
