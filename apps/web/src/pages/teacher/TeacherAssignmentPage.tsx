import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { formatInput, signatureLine, type AssignmentDetail, type AssignmentGradingState, type GradebookRow, type SubmissionListItem } from "@code-arena/shared";
import { Gradebook } from "@/components/grading/Gradebook";
import { GradeButton, GradingProgress } from "@/components/grading/GradingControl";
import { GradingBadge } from "@/components/teacher/GradingBadge";
import { LanguageBadges } from "@/components/LanguageBadges";
import { Markdown } from "@/components/Markdown";
import { SubmissionStatusBadge } from "@/components/VerdictBadge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "../../lib/api";
import { deleteAssignment, formatDateTime, getAssignment, getGradebook, getGradingState, listSubmissions, startGrading } from "../../lib/teacherApi";

export function TeacherAssignmentPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [a, setA] = useState<AssignmentDetail | null>(null);
  const [subs, setSubs] = useState<SubmissionListItem[] | null>(null);
  const [onlyLatest, setOnlyLatest] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "grades" ? "grades" : "subs";
  const [gstate, setGstate] = useState<AssignmentGradingState | null>(null);
  const [rows, setRows] = useState<GradebookRow[] | null>(null);
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const loadRows = useCallback(() => {
    getGradebook(id).then((r) => { setRows(r); setRowsError(null); }, (e) => setRowsError(errorMessage(e)));
  }, [id]);

  useEffect(() => {
    getGradingState(id).then(setGstate, () => {});
    loadRows();
  }, [id, loadRows]);

  const grading = gstate?.gradingStatus === "grading";
  useEffect(() => {
    if (!grading) return;
    const t = setInterval(() => {
      getGradingState(id).then((st) => {
        setGstate(st);
        if (st.gradingStatus !== "grading") {
          loadRows();
          getAssignment(id).then(setA, () => {});
          toast.success("Đã chấm xong");
        }
      }, () => {});
    }, 3000);
    return () => clearInterval(t);
  }, [grading, id, loadRows]);

  async function onGrade() {
    setStarting(true);
    try {
      await startGrading(id);
      setGstate(await getGradingState(id));
      setA((cur) => (cur ? { ...cur, gradingStatus: "grading" } : cur));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setStarting(false);
    }
  }

  useEffect(() => {
    getAssignment(id).then(setA, (e) => setError(errorMessage(e)));
  }, [id]);

  const loadSubs = useCallback(() => {
    listSubmissions(id).then(setSubs, (e) => setError(errorMessage(e)));
  }, [id]);

  useEffect(loadSubs, [loadSubs]);

  const pending = subs?.some((s) => s.status === "queued" || s.status === "running") ?? false;
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(loadSubs, 5000);
    return () => clearInterval(t);
  }, [pending, loadSubs]);

  async function onDelete() {
    if (!a) return;
    setDeleting(true);
    try {
      await deleteAssignment(a.id);
      toast.success(`Đã xoá bài tập ${a.code}`);
      navigate("/");
    } catch (e) {
      toast.error(errorMessage(e));
      setDeleting(false);
    }
  }

  if (!a) {
    return error ? (
      <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
    ) : (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-8 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  const samples = a.testCases.filter((t) => t.isSample).length;
  const hidden = a.testCases.length - samples;
  const shown = (subs ?? []).filter((s) => !onlyLatest || s.isLatest);

  return (
    <div className="flex flex-col gap-4">
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-2">
              <CardTitle className="text-2xl">{a.code} - {a.title}</CardTitle>
              <div><GradingBadge status={a.gradingStatus} /></div>
            </div>
            <div className="flex gap-2">
              <GradeButton state={gstate} starting={starting} onStart={onGrade} />
              <Button asChild variant="outline">
                <Link to={`/assignments/${a.id}/edit`}><Pencil />Sửa</Link>
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" className="text-destructive hover:text-destructive">
                    <Trash2 />Xoá
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Xoá bài tập "{a.code} - {a.title}"?</AlertDialogTitle>
                    <AlertDialogDescription>Mọi bài nộp sẽ bị xoá theo. Không thể hoàn tác.</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Huỷ</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" disabled={deleting} onClick={onDelete}>Xoá</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-sm [&_dt]:text-muted-foreground [&_dd]:m-0">
            <dt>Ngôn ngữ</dt><dd><LanguageBadges languages={a.languages} /></dd>
            <dt>Giới hạn</dt><dd>{a.timeLimitMs} ms, {a.memoryLimitMb} MB</dd>
            <dt>Hạn nộp</dt><dd>{formatDateTime(a.deadlineAt)}</dd>
            <dt>Test</dt><dd>{a.testCases.length} ({samples} mẫu, {hidden} ẩn)</dd>
            <dt>Rubric</dt>
            <dd>
              <ul className="m-0 pl-4.5 list-disc">
                {a.rubric.map((c) => (
                  <li key={c.id}>
                    <b>{c.name}</b> ({c.maxPoints} điểm)
                    {c.description && <span className="text-muted-foreground"> - {c.description}</span>}
                    {c.levels.length > 0 && (
                      <ul className="m-0 list-none pl-0 text-muted-foreground">
                        {c.levels.map((l) => <li key={l.points}>{l.points}đ — {l.description}</li>)}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </dd>
          </dl>
          {a.signature && (
            <div className="flex flex-col gap-2">
              <h4 className="font-semibold">Hàm sinh viên cần viết</h4>
              <pre className="overflow-auto rounded-md bg-muted p-3 font-mono text-[13px]">{a.languages.map((l) => signatureLine(a.signature!, l)).join("\n")}</pre>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Loại</TableHead>
                    <TableHead>Input</TableHead>
                    <TableHead>Output</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {a.testCases.map((t, i) => (
                    <TableRow key={t.id}>
                      <TableCell>{i + 1}</TableCell>
                      <TableCell>{t.isSample ? "Mẫu" : "Ẩn"}</TableCell>
                      <TableCell className="max-w-96 truncate font-mono text-xs">{formatInput(a.signature!, t.input, 120)}</TableCell>
                      <TableCell className="max-w-64 truncate font-mono text-xs">{t.expectedOutput.length > 120 ? `${t.expectedOutput.slice(0, 119)}…` : t.expectedOutput}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {grading && gstate && <GradingProgress state={gstate} />}
          <Separator />
          <h4 className="font-semibold">Đề bài</h4>
          <div className="max-h-120 overflow-auto rounded-md border bg-muted/40 p-3">
            <Markdown>{a.statementMd}</Markdown>
          </div>
          {a.starterCode && Object.keys(a.starterCode).length > 0 && (
            <div className="flex flex-col gap-2">
              <h4 className="font-semibold">Khung code riêng</h4>
              {a.languages.filter((l) => a.starterCode?.[l] !== undefined).map((l) => (
                <details key={l} className="rounded-md border px-3 py-2">
                  <summary className="cursor-pointer text-sm font-medium">
                    {l === "cpp" ? "C++" : "Python"} <Badge variant="secondary" className="ml-2">Khung code riêng</Badge>
                  </summary>
                  <pre className="mt-2 overflow-auto rounded-md bg-muted p-3 font-mono text-[13px]">{a.starterCode![l]}</pre>
                </details>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={(v) => setParams(v === "grades" ? { tab: "grades" } : {}, { replace: true })}>
        <TabsList>
          <TabsTrigger value="subs">Bài nộp</TabsTrigger>
          <TabsTrigger value="grades">Bảng điểm</TabsTrigger>
        </TabsList>
        <TabsContent value="subs" className="flex flex-col gap-4">
      <div className="mt-2 flex items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">Bài nộp</h3>
        <div className="flex items-center gap-2">
          <Checkbox id="only-latest" checked={onlyLatest} onCheckedChange={(v) => setOnlyLatest(v === true)} />
          <Label htmlFor="only-latest">Chỉ hiện bài mới nhất</Label>
        </div>
      </div>
      {!subs && (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      )}
      {subs && shown.length === 0 && (
        <Card>
          <CardContent className="py-6 text-center text-muted-foreground">Chưa có bài nộp.</CardContent>
        </Card>
      )}
      {shown.length > 0 && (
        <Card className="py-0 overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sinh viên</TableHead>
                <TableHead>Thời gian nộp</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead className="text-right">Đạt / Tổng</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <Button asChild variant="link" className="h-auto p-0">
                      <Link to={`/submissions/${s.id}`}>{s.student.name}</Link>
                    </Button>
                    <div className="text-xs text-muted-foreground">{s.student.email}</div>
                  </TableCell>
                  <TableCell>{formatDateTime(s.createdAt)}</TableCell>
                  <TableCell><SubmissionStatusBadge status={s.status} verdict={s.verdict} /></TableCell>
                  <TableCell className="text-right">{s.passed}/{s.total}</TableCell>
                  <TableCell>{s.isLatest && <Badge variant="outline">mới nhất</Badge>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
        </TabsContent>
        <TabsContent value="grades">
          <Gradebook rows={rows} error={rowsError} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
