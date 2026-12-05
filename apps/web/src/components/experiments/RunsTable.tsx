import { useState } from "react";
import type { ExperimentRunRow, GradingPlan } from "@code-arena/shared";
import { useNavigate } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { CATEGORY_LABEL } from "../../lib/experimentsApi";

export function RunsTable({ runs, plans }: { runs: ExperimentRunRow[]; plans: GradingPlan[] }) {
  const [plan, setPlan] = useState("all");
  const navigate = useNavigate();
  const shown = runs.filter((r) => plan === "all" || r.plan === plan);
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle>Các lượt chấm ({shown.length})</CardTitle>
          <Select value={plan} onValueChange={setPlan}>
            <SelectTrigger size="sm" className="w-44"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Mọi phương án</SelectItem>
              {plans.map((p) => <SelectItem key={p} value={p}>Phương án {p}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">Chưa có lượt chấm nào.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Bài</TableHead>
                <TableHead>Loại</TableHead>
                <TableHead>PA</TableHead>
                <TableHead>Lần</TableHead>
                <TableHead>AI vs chuẩn</TableHead>
                <TableHead className="text-right">Attempts</TableHead>
                <TableHead>Self-check</TableHead>
                <TableHead className="text-right">Độ trễ</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => {
                const diff = r.totalScore != null && r.groundTruthTotal != null ? r.totalScore - r.groundTruthTotal : null;
                return (
                  <TableRow key={r.gradingRunId} className="cursor-pointer" onClick={() => navigate(`/submissions/${r.submissionId}`)}>
                    <TableCell className="font-medium">{r.label}</TableCell>
                    <TableCell>{r.category ? CATEGORY_LABEL[r.category] : "-"}</TableCell>
                    <TableCell><Badge variant="outline">{r.plan}</Badge></TableCell>
                    <TableCell>{r.repeatIndex + 1}</TableCell>
                    <TableCell>
                      {r.error ? (
                        <Tooltip>
                          <TooltipTrigger asChild><Badge variant="destructive">Lỗi</Badge></TooltipTrigger>
                          <TooltipContent className="max-w-sm">{r.error}</TooltipContent>
                        </Tooltip>
                      ) : (
                        <span className="tabular-nums">
                          {r.totalScore?.toFixed(2) ?? "-"} vs {r.groundTruthTotal?.toFixed(2) ?? "-"}
                          {diff != null && (
                            <span className={cn("ml-2 font-medium", Math.abs(diff) <= 0.5 ? "text-emerald-700" : diff > 0 ? "text-red-600" : "text-amber-600")}>
                              ({diff > 0 ? "+" : ""}{diff.toFixed(2)})
                            </span>
                          )}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">{r.attempts}</TableCell>
                    <TableCell>
                      {r.selfCheckErrors.length === 0 ? <span className="text-muted-foreground">-</span> : (
                        <Tooltip>
                          <TooltipTrigger asChild><Badge variant="outline" className="border-amber-300 text-amber-800">{r.selfCheckErrors.length} lỗi</Badge></TooltipTrigger>
                          <TooltipContent className="max-w-sm">
                            <ul className="list-disc pl-4">{r.selfCheckErrors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                          </TooltipContent>
                        </Tooltip>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.latencyMs != null ? `${(r.latencyMs / 1000).toFixed(1)} s` : "-"}</TableCell>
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
