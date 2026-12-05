import { useMemo, useState } from "react";
import type { Dataset, DatasetCategory, DatasetItem } from "@code-arena/shared";
import { Flag, PenLine, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { VerdictBadge } from "@/components/VerdictBadge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { LanguageBadges } from "@/components/LanguageBadges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { errorMessage } from "../../lib/api";
import { CATEGORY_LABEL, patchDatasetItem, scanDataset } from "../../lib/experimentsApi";
import { GroundTruthDialog } from "./GroundTruthDialog";

const RISK: Record<string, string> = {
  low: "bg-emerald-100 text-emerald-800",
  medium: "bg-amber-100 text-amber-800",
  high: "bg-red-100 text-red-800",
};
const RISK_LABEL: Record<string, string> = { low: "Thấp", medium: "Vừa", high: "Cao" };

export function DatasetTab({ data, onChange, reload }: { data: Dataset; onChange: (d: Dataset) => void; reload: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [scanning, setScanning] = useState<string | null>(null);

  const replace = (it: DatasetItem) =>
    onChange({
      ...data,
      items: data.items.map((x) => (x.submissionId === it.submissionId ? it : x)),
      assignments: data.assignments.map((a) =>
        a.id === it.assignmentId
          ? { ...a, groundTruthCount: data.items.filter((x) => x.assignmentId === a.id && (x.submissionId === it.submissionId ? it : x).groundTruth).length }
          : a,
      ),
    });

  async function patch(it: DatasetItem, body: { category?: DatasetCategory | null; inConsistencySet?: boolean }) {
    try {
      replace(await patchDatasetItem(it.submissionId, body));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }

  async function scan(id: string) {
    setScanning(id);
    try {
      await scanDataset(id);
      toast.success("Đã yêu cầu quét lại Nhóm 1.1");
      setTimeout(reload, 3000);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setScanning(null);
    }
  }

  const ordered = useMemo(() => data.items, [data.items]);
  const current = ordered.find((i) => i.submissionId === openId) ?? null;
  const nextItem = current
    ? ([...ordered.slice(ordered.indexOf(current) + 1), ...ordered.slice(0, ordered.indexOf(current))].find((i) => !i.groundTruth) ?? null)
    : null;
  const graded = data.items.filter((i) => i.groundTruth).length;
  const stable = data.items.filter((i) => i.inConsistencySet).length;

  if (data.assignments.length === 0)
    return (
      <Alert>
        <AlertTitle>Chưa có bộ dữ liệu</AlertTitle>
        <AlertDescription>Chưa có bài tập nào được đánh dấu là dữ liệu thực nghiệm.</AlertDescription>
      </Alert>
    );

  return (
    <div className="flex flex-col gap-4">
      <Alert>
        <PenLine />
        <AlertTitle>Điểm chuẩn phải do giảng viên tự chấm tay</AlertTitle>
        <AlertDescription>
          {graded}/{data.items.length} bài đã chấm, {stable}/10 bài thuộc tập ổn định.
        </AlertDescription>
      </Alert>

      {data.assignments.map((a) => {
        const items = ordered.filter((i) => i.assignmentId === a.id);
        const pct = a.itemCount ? (a.groundTruthCount / a.itemCount) * 100 : 0;
        return (
          <Card key={a.id}>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-2">
                  <CardTitle>{a.code} - {a.title}</CardTitle>
                  <div className="flex flex-wrap gap-1.5">
                    <LanguageBadges languages={a.languages} variant="outline" />
                    {a.rubric.map((c) => <Badge key={c.id} variant="secondary">{c.name} ({c.maxPoints})</Badge>)}
                  </div>
                </div>
                <Button variant="outline" size="sm" disabled={scanning === a.id} onClick={() => void scan(a.id)}>
                  <RefreshCw className={cn(scanning === a.id && "animate-spin")} />
                  Quét lại Nhóm 1.1
                </Button>
              </div>
              <div className="mt-2 flex items-center gap-3 text-sm">
                <Progress value={pct} className="max-w-xs" />
                <span className="text-muted-foreground">{a.groundTruthCount}/{a.itemCount} bài có điểm chuẩn</span>
              </div>
            </CardHeader>
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-6">Bài</TableHead>
                    <TableHead>Loại</TableHead>
                    <TableHead>Kết quả test</TableHead>
                    <TableHead>Tương đồng</TableHead>
                    <TableHead>Điểm chuẩn</TableHead>
                    <TableHead>Tập ổn định</TableHead>
                    <TableHead className="pr-6 text-right" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((it) => (
                    <TableRow key={it.submissionId}>
                      <TableCell className="pl-6 font-medium">{it.label}</TableCell>
                      <TableCell>
                        <Select value={it.category ?? "none"} onValueChange={(v) => void patch(it, { category: v === "none" ? null : (v as DatasetCategory) })}>
                          <SelectTrigger size="sm" className="w-40"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Chưa gán</SelectItem>
                            {Object.entries(CATEGORY_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {it.verdict ? <VerdictBadge verdict={it.verdict} short /> : <span className="text-muted-foreground">-</span>}
                          <span className="text-xs text-muted-foreground">{it.passed}/{it.total}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {it.similarity ? (
                          <div className="flex items-center gap-1.5">
                            <span>{Math.round(it.similarity.maxSimilarity)}%</span>
                            <Badge variant="outline" className={cn("border-transparent", RISK[it.similarity.riskLevel])}>{RISK_LABEL[it.similarity.riskLevel]}</Badge>
                            {it.flagged && <Flag className="size-4 text-red-600" />}
                          </div>
                        ) : <span className="text-muted-foreground">-</span>}
                      </TableCell>
                      <TableCell>
                        {it.groundTruthTotal != null ? <span className="font-semibold">{it.groundTruthTotal.toFixed(2)}</span> : <span className="text-muted-foreground">Chưa chấm</span>}
                      </TableCell>
                      <TableCell>
                        <Checkbox
                          aria-label="Thuộc tập ổn định"
                          checked={it.inConsistencySet}
                          onCheckedChange={(v) => void patch(it, { inConsistencySet: v === true })}
                        />
                      </TableCell>
                      <TableCell className="pr-6 text-right">
                        <Button size="sm" variant={it.groundTruth ? "outline" : "default"} onClick={() => setOpenId(it.submissionId)}>
                          <PenLine />Chấm tay
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        );
      })}

      <GroundTruthDialog
        item={current}
        assignment={data.assignments.find((a) => a.id === current?.assignmentId)}
        nextItem={nextItem}
        onClose={() => setOpenId(null)}
        onSaved={replace}
        onNext={(n) => setOpenId(n.submissionId)}
      />
    </div>
  );
}
