import type { DatasetCategory, ExperimentDetail, PlanMetrics } from "@code-arena/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { CATEGORY_LABEL, fmt } from "../../lib/experimentsApi";

type Row = { label: string; get: (m: PlanMetrics) => number | null; show: (m: PlanMetrics) => string; best?: "min" | "max" };

const ROWS: Row[] = [
  { label: "MAE (sai số tuyệt đối TB)", get: (m) => m.mae, show: (m) => fmt(m.mae), best: "min" },
  { label: "Bias (AI - chuẩn)", get: (m) => (m.bias == null ? null : Math.abs(m.bias)), show: (m) => (m.bias == null ? "-" : (m.bias > 0 ? "+" : "") + m.bias.toFixed(2)), best: "min" },
  { label: "% lệch ≤ 0.5", get: (m) => m.within05, show: (m) => (m.within05 == null ? "-" : `${m.within05.toFixed(0)}%`), best: "max" },
  { label: "Lỗi self-check", get: (m) => m.selfCheckFailures, show: (m) => String(m.selfCheckFailures), best: "min" },
  { label: "Phát hiện lộ đáp án", get: (m) => m.leakDetections, show: (m) => String(m.leakDetections), best: "min" },
  { label: "Số lần chấm TB (attempts)", get: (m) => m.avgAttempts, show: (m) => fmt(m.avgAttempts) },
  {
    label: "Vấn đáp xoáy đúng dòng",
    get: (m) => m.vivaTargetingRate,
    show: (m) => (m.vivaTargetingRate == null ? "-" : `${m.vivaTargetingRate.toFixed(0)}% (${m.vivaTargetedQuestions}/${m.vivaQuestions} câu, ${m.vivaFlaggedCases} ca)`),
    best: "max",
  },
  { label: "Độ trễ TB", get: (m) => m.avgLatencyMs, show: (m) => (m.avgLatencyMs == null ? "-" : `${(m.avgLatencyMs / 1000).toFixed(1)} s`), best: "min" },
  { label: "Tokens (vào / ra)", get: (m) => m.totalPromptTokens + m.totalCompletionTokens, show: (m) => `${m.totalPromptTokens.toLocaleString("vi-VN")} / ${m.totalCompletionTokens.toLocaleString("vi-VN")}` },
  { label: "Số lượt chấm (lỗi)", get: () => null, show: (m) => `${m.runs} (${m.failedRuns})` },
];
const CONSISTENCY_ROWS: Row[] = [
  { label: "Số bài không ổn định", get: (m) => m.unstableSubmissions, show: (m) => String(m.unstableSubmissions ?? "-"), best: "min" },
  { label: "Số lần lệch > 0.5", get: (m) => m.deviatingRuns, show: (m) => String(m.deviatingRuns ?? "-"), best: "min" },
  { label: "Độ lệch chuẩn TB", get: (m) => m.meanStdDev, show: (m) => fmt(m.meanStdDev), best: "min" },
];

function bestSet(vals: (number | null)[], mode?: "min" | "max") {
  const nums = vals.filter((v): v is number => v != null);
  if (!mode || nums.length < 2) return null;
  const b = mode === "min" ? Math.min(...nums) : Math.max(...nums);
  if (nums.every((n) => n === b)) return null;
  return b;
}
const hi = (on: boolean) => (on ? "font-semibold text-emerald-700" : "");

export function ComparisonTable({ d }: { d: ExperimentDetail }) {
  const rows = d.kind === "consistency" ? [...CONSISTENCY_ROWS, ...ROWS] : ROWS;
  return (
    <Card>
      <CardHeader><CardTitle>So sánh phương án</CardTitle></CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Chỉ số</TableHead>
              {d.metrics.map((m) => <TableHead key={m.plan} className="text-right">Phương án {m.plan}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const best = bestSet(d.metrics.map(r.get), r.best);
              return (
                <TableRow key={r.label}>
                  <TableCell>{r.label}</TableCell>
                  {d.metrics.map((m) => (
                    <TableCell key={m.plan} className={cn("text-right tabular-nums", hi(best != null && r.get(m) === best))}>{r.show(m)}</TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function MaeBars({ metrics }: { metrics: PlanMetrics[] }) {
  const vals = metrics.map((m) => m.mae).filter((v): v is number => v != null);
  if (vals.length === 0) return null;
  const max = Math.max(...vals, 0.01);
  const min = Math.min(...vals);
  return (
    <Card>
      <CardHeader><CardTitle>MAE theo phương án (thấp hơn là tốt hơn)</CardTitle></CardHeader>
      <CardContent className="flex flex-col gap-2">
        {metrics.map((m) => (
          <div key={m.plan} className="flex items-center gap-3 text-sm">
            <span className="w-6 font-medium">{m.plan}</span>
            <div className="h-5 flex-1 rounded bg-muted">
              <div
                className={cn("h-full rounded", m.mae === min ? "bg-emerald-500" : "bg-primary/60")}
                style={{ width: `${((m.mae ?? 0) / max) * 100}%` }}
              />
            </div>
            <span className="w-12 text-right tabular-nums">{fmt(m.mae)}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function BreakdownTable({ title, keys, label, get, metrics }: {
  title: string; keys: string[]; label: (k: string) => string; get: (m: PlanMetrics, k: string) => number | undefined; metrics: PlanMetrics[];
}) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent>
        {keys.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có dữ liệu.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead />
                {metrics.map((m) => <TableHead key={m.plan} className="text-right">{m.plan}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.map((k) => {
                const best = bestSet(metrics.map((m) => get(m, k) ?? null), "min");
                return (
                  <TableRow key={k}>
                    <TableCell>{label(k)}</TableCell>
                    {metrics.map((m) => (
                      <TableCell key={m.plan} className={cn("text-right tabular-nums", hi(best != null && get(m, k) === best))}>{fmt(get(m, k))}</TableCell>
                    ))}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export function BreakdownTables({ d, criterionName }: { d: ExperimentDetail; criterionName: (k: string) => string }) {
  const critKeys = [...new Set(d.metrics.flatMap((m) => Object.keys(m.maeByCriterion)))];
  const catKeys = [...new Set(d.metrics.flatMap((m) => Object.keys(m.maeByCategory)))];
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <BreakdownTable title="MAE theo tiêu chí" keys={critKeys} label={criterionName} get={(m, k) => m.maeByCriterion[k]} metrics={d.metrics} />
      <BreakdownTable
        title="MAE theo loại bài"
        keys={catKeys}
        label={(k) => CATEGORY_LABEL[k as DatasetCategory] ?? k}
        get={(m, k) => m.maeByCategory[k as DatasetCategory]}
        metrics={d.metrics}
      />
    </div>
  );
}
