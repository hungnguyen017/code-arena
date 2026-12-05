import type { GradebookRow } from "@code-arena/shared";
import { ExternalLink, Flag } from "lucide-react";
import { Link } from "react-router";
import { SubmissionStatusBadge } from "@/components/VerdictBadge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { ReviewStatusBadge } from "./ReviewStatusBadge";
import { SimilarityBadge, formatPercent } from "./SimilarityBadge";

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <Card className="gap-1 py-3 shadow-none">
      <CardContent className="px-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-2xl font-semibold">{value}</div>
      </CardContent>
    </Card>
  );
}

export function Gradebook({ rows, error }: { rows: GradebookRow[] | null; error: string | null }) {
  if (error) return <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>;
  if (!rows)
    return (
      <div className="flex flex-col gap-2">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  if (rows.length === 0)
    return <Card><CardContent className="py-6 text-center text-muted-foreground">Chưa có bài nộp để chấm.</CardContent></Card>;

  const graded = rows.filter((r) => r.grade);
  const pending = rows.filter((r) => r.grade?.reviewStatus === "pending_review").length;
  const avg = graded.length ? (graded.reduce((t, r) => t + r.grade!.finalScore, 0) / graded.length).toFixed(2) : "—";

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Số bài" value={rows.length} />
        <Stat label="Đã chấm" value={graded.length} />
        <Stat label="Chờ duyệt" value={pending} />
        <Stat label="Điểm trung bình" value={avg} />
      </div>
      <Card className="overflow-hidden py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Sinh viên</TableHead>
              <TableHead>Kết quả test</TableHead>
              <TableHead>Tương đồng</TableHead>
              <TableHead>Điểm</TableHead>
              <TableHead>Trạng thái duyệt</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const g = r.grade;
              return (
                <TableRow key={r.submission.id} className={cn(r.flagged && "bg-destructive/5")}>
                  <TableCell>
                    <div className="flex items-center gap-1.5 font-medium">
                      {r.flagged && <Flag className="size-3.5 text-destructive" />}{r.student.name}
                    </div>
                    <div className="text-xs text-muted-foreground">{r.student.email}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <SubmissionStatusBadge status={r.submission.status} verdict={r.submission.verdict} />
                      <span className="text-xs text-muted-foreground">{r.submission.passed}/{r.submission.total}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    {r.similarity ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{formatPercent(r.similarity.maxSimilarity)}</span>
                        <SimilarityBadge risk={r.similarity.riskLevel} />
                        {r.similarity.reportUrl && (
                          <a href={r.similarity.reportUrl} target="_blank" rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                            Báo cáo 1.1<ExternalLink className="size-3" />
                          </a>
                        )}
                      </div>
                    ) : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell>
                    {g ? (
                      <div className="flex items-baseline gap-2">
                        <b>{g.finalScore}</b><span className="text-muted-foreground">/ {g.maxScore}</span>
                        {g.finalScore !== g.aiTotalScore && (
                          <span className="text-xs text-muted-foreground line-through">{g.aiTotalScore}</span>
                        )}
                      </div>
                    ) : <span className="text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell>{g ? <ReviewStatusBadge status={g.reviewStatus} /> : <span className="text-muted-foreground">Chưa chấm</span>}</TableCell>
                  <TableCell className="text-right">
                    <Button asChild variant="outline" size="sm"><Link to={`/submissions/${r.submission.id}`}>Xem</Link></Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
