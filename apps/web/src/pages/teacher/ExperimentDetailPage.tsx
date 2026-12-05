import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import type { Dataset, ExperimentDetail } from "@code-arena/shared";
import { ArrowLeft, Download, XCircle } from "lucide-react";
import { toast } from "sonner";
import { BreakdownTables, ComparisonTable, MaeBars } from "@/components/experiments/MetricsTables";
import { RunsTable } from "@/components/experiments/RunsTable";
import { ExperimentStatusBadge } from "@/components/experiments/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "../../lib/api";
import { KIND_LABEL, cancelExperiment, exportCsvUrl, getDataset, getExperiment, hhmm, isActive } from "../../lib/experimentsApi";
import { formatDateTime } from "../../lib/teacherApi";

export function ExperimentDetailPage() {
  const { id = "" } = useParams();
  const [d, setD] = useState<ExperimentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dataset, setDataset] = useState<Dataset | null>(null);

  const load = useCallback(() => {
    getExperiment(id).then((x) => { setD(x); setError(null); }, (e) => setError(errorMessage(e)));
  }, [id]);
  useEffect(load, [load]);
  useEffect(() => { getDataset().then(setDataset, () => {}); }, []);

  const active = d ? isActive(d.status) : false;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [active, load]);

  const criterionName = (key: string) => {
    for (const a of dataset?.assignments ?? []) {
      const c = a.rubric.find((r) => r.key === key);
      if (c) return c.name;
    }
    return key;
  };

  async function cancel() {
    try {
      await cancelExperiment(id);
      toast.success("Đã huỷ thực nghiệm");
      load();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  const back = (
    <Button asChild variant="ghost" size="sm" className="self-start">
      <Link to="/experiments?tab=results"><ArrowLeft />Danh sách thực nghiệm</Link>
    </Button>
  );

  if (!d)
    return (
      <div className="flex flex-col gap-4">
        {back}
        {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : (
          <><Skeleton className="h-32 w-full" /><Skeleton className="h-72 w-full" /></>
        )}
      </div>
    );

  const done = d.completedRuns + d.failedRuns;
  return (
    <div className="flex flex-col gap-4">
      {back}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-2">
              <CardTitle className="text-2xl">{d.name}</CardTitle>
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <ExperimentStatusBadge e={d} />
                <span>{KIND_LABEL[d.kind]}</span>
                <span>·</span>
                <span>{d.model}</span>
                <span>·</span>
                {d.plans.map((p) => <Badge key={p} variant="outline">{p}</Badge>)}
                <span>x{d.repeats} lần</span>
                <span>·</span>
                <span>{formatDateTime(d.createdAt)}</span>
              </div>
            </div>
            <div className="flex gap-2">
              {active && <Button variant="outline" onClick={() => void cancel()}><XCircle />Huỷ</Button>}
              <Button asChild variant="outline"><a href={exportCsvUrl(d.id)} download><Download />Tải CSV</a></Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center gap-3 text-sm">
            <Progress value={d.plannedRuns ? (done / d.plannedRuns) * 100 : 0} className="max-w-md" />
            <span>{d.completedRuns}/{d.plannedRuns} lượt chấm{d.failedRuns > 0 && <span className="text-destructive"> ({d.failedRuns} lỗi)</span>}</span>
          </div>
          {d.status === "paused_rate_limit" && (
            <Alert>
              <AlertTitle>Tạm dừng do hết lượt gọi LLM</AlertTitle>
              <AlertDescription>Sẽ tự chạy tiếp{d.resumeAt ? ` lúc ${hhmm(d.resumeAt)} (${new Date(d.resumeAt).toLocaleDateString("vi-VN")})` : " khi có lượt"}.</AlertDescription>
            </Alert>
          )}
          {d.lastError && (
            <Alert variant={d.status === "failed" ? "destructive" : "default"}>
              <AlertTitle>Lỗi gần nhất</AlertTitle>
              <AlertDescription>{d.lastError}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>

      {d.metrics.length === 0 ? (
        <Alert><AlertDescription>Chưa có số liệu. Kết quả sẽ hiện khi có lượt chấm hoàn tất.</AlertDescription></Alert>
      ) : (
        <>
          <ComparisonTable d={d} />
          {d.kind === "accuracy" && <MaeBars metrics={d.metrics} />}
          {d.kind === "accuracy" && <BreakdownTables d={d} criterionName={criterionName} />}
        </>
      )}
      <RunsTable runs={d.runs} plans={d.plans} />
    </div>
  );
}
