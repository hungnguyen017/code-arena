import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { AssignmentDetail, SubmissionListItem } from "@code-arena/shared";
import { GradingBadge } from "@/components/teacher/GradingBadge";
import { Markdown } from "@/components/Markdown";
import { SubmissionStatusBadge } from "@/components/VerdictBadge";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "../../lib/api";
import { LANGUAGE_LABEL, deleteAssignment, formatDateTime, getAssignment, listSubmissions } from "../../lib/teacherApi";

export function TeacherAssignmentPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [a, setA] = useState<AssignmentDetail | null>(null);
  const [subs, setSubs] = useState<SubmissionListItem[] | null>(null);
  const [onlyLatest, setOnlyLatest] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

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
            <dt>Ngôn ngữ</dt><dd>{LANGUAGE_LABEL[a.language]}</dd>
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
                  </li>
                ))}
              </ul>
            </dd>
          </dl>
          <Separator />
          <h4 className="font-semibold">Đề bài</h4>
          <div className="max-h-120 overflow-auto rounded-md border bg-muted/40 p-3">
            <Markdown>{a.statementMd}</Markdown>
          </div>
        </CardContent>
      </Card>

      <div className="mt-4 flex items-center justify-between gap-3">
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
    </div>
  );
}
