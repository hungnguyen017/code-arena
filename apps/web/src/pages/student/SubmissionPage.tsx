import type { FunctionSignature, SubmissionDetail } from "@code-arena/shared";
import { CircleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { CodeEditor } from "@/components/CodeEditor";
import { CodeTestTable, CompileErrorBox } from "@/components/CodeTestResults";
import { GradeCard, GradePlaceholder, type SimilarityInfo } from "@/components/grading/GradeCard";
import { SubmissionStatusBadge } from "@/components/VerdictBadge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { getAssignment, getSubmission } from "@/lib/studentApi";
import { getGradebook } from "@/lib/teacherApi";

export function SubmissionPage() {
  const { id = "" } = useParams();
  const [s, setS] = useState<SubmissionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signature, setSignature] = useState<FunctionSignature | undefined>();

  const { me } = useAuth();
  const isTeacher = me?.role === "teacher";
  const [similarity, setSimilarity] = useState<SimilarityInfo | null>(null);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    if (!isTeacher || !s?.grade?.plagiarismFlag) return;
    getGradebook(s.assignmentId).then(
      (rows) => setSimilarity(rows.find((r) => r.submission.id === s.id)?.similarity ?? null),
      () => {},
    );
  }, [isTeacher, s?.id, s?.assignmentId, s?.grade?.plagiarismFlag, s?.grade?.gradingRunId]);

  const assignmentId = s?.assignmentId;
  useEffect(() => {
    if (!assignmentId) return;
    getAssignment(assignmentId).then((a) => setSignature(a.signature ?? undefined), () => {});
  }, [assignmentId]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    if (version === 0) setS(null);
    const load = async () => {
      try {
        const data = await getSubmission(id);
        if (cancelled) return;
        setS(data);
        setError(null);
        if (data.status === "queued" || data.status === "running") timer = window.setTimeout(load, 2000);
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      }
    };
    load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [id, version]);

  if (error)
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  if (!s)
    return (
      <div className="grid gap-4">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );

  const m = s.metrics;
  const pending = s.status === "queued" || s.status === "running";
  const pct = s.total > 0 ? Math.round((s.passed / s.total) * 100) : 0;

  return (
    <div className="grid gap-4">
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink asChild><Link to={`/assignments/${s.assignmentId}`}>Về bài tập</Link></BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbPage>Bài nộp</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{s.student.name}</CardTitle>
          <CardDescription>
            {s.student.email} · Nộp lúc {new Date(s.createdAt).toLocaleString("vi-VN")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          {s.status === "judged" ? (
            <div className="grid min-w-64 flex-1 gap-1.5 text-sm">
              <span>Đạt <b>{s.passed}/{s.total}</b> test</span>
              <Progress value={pct} className="max-w-sm" />
            </div>
          ) : (
            pending && <p className="text-sm text-muted-foreground">Đang chấm, trang sẽ tự cập nhật…</p>
          )}
          <SubmissionStatusBadge status={s.status} verdict={s.verdict} className="px-4 py-1.5 text-base" />
        </CardContent>
      </Card>

      {s.errorMessage && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Lỗi hệ thống</AlertTitle>
          <AlertDescription>{s.errorMessage}</AlertDescription>
        </Alert>
      )}
      {s.compileError && <CompileErrorBox text={s.compileError} />}

      {s.tests.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Kết quả từng test</CardTitle></CardHeader>
          <CardContent><CodeTestTable tests={s.tests} signature={signature} /></CardContent>
        </Card>
      )}

      {m && (
        <Card>
          <CardHeader><CardTitle>Chỉ số mã nguồn</CardTitle></CardHeader>
          <CardContent className="grid gap-4">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {[
                ["Số dòng", m.loc],
                ["Dòng code", m.sloc],
                ["Dòng chú thích", m.commentLines],
                ["Độ sâu lồng nhau tối đa", m.maxNestingDepth],
                ["Số hàm", m.functionCount],
                ["Hàm dài nhất (dòng)", m.longestFunctionLines],
              ].map(([k, v]) => (
                <Card key={k} className="gap-1 bg-muted/50 py-3 shadow-none">
                  <CardContent className="px-4">
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="text-lg font-semibold">{v}</dd>
                  </CardContent>
                </Card>
              ))}
            </dl>
            <Separator />
            <div>
              <h4 className="mb-1 text-sm font-medium">Vấn đề về phong cách code</h4>
              {m.styleIssues.length === 0 ? (
                <p className="text-sm text-muted-foreground">Không phát hiện vấn đề.</p>
              ) : (
                <ul className="grid gap-1 text-sm">
                  {m.styleIssues.map((i, idx) => (
                    <li key={idx}><span className="mr-2 font-mono text-xs text-muted-foreground">dòng {i.line}</span>{i.message}</li>
                  ))}
                </ul>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader><CardTitle>Mã nguồn</CardTitle></CardHeader>
        <CardContent className="grid gap-2">
          <CodeEditor value={s.sourceCode} language={s.language} readOnly height={420} highlightLines={s.editableRanges} />
          {s.editableRanges && (
            <p className="text-xs text-muted-foreground">
              <span className="mr-1 inline-block h-3 w-5 rounded-sm border border-blue-500/40 bg-blue-500/10 align-middle" />
              Phần tô xanh là code của học sinh; phần còn lại là khung code của giáo viên.
            </p>
          )}
        </CardContent>
      </Card>

      {s.grade ? (
        <GradeCard
          grade={s.grade}
          teacher={isTeacher}
          submissionId={s.id}
          similarity={similarity}
          onChanged={reload}
        />
      ) : (
        !isTeacher && <GradePlaceholder />
      )}
    </div>
  );
}
