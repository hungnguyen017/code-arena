import { useState } from "react";
import type { ExperimentSummary } from "@code-arena/shared";
import { Eye, Trash2, XCircle } from "lucide-react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "../../lib/api";
import { formatDateTime } from "../../lib/teacherApi";
import { KIND_LABEL, cancelExperiment, deleteExperiment, isActive } from "../../lib/experimentsApi";
import { ExperimentStatusBadge } from "./StatusBadge";

export function ResultsTab({ list, error, reload }: { list: ExperimentSummary[] | null; error: string | null; reload: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);

  async function act(id: string, fn: (id: string) => Promise<unknown>, msg: string) {
    setBusy(id);
    try {
      await fn(id);
      toast.success(msg);
      reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  if (error) return <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>;
  if (list && list.length === 0)
    return <Card><CardContent className="py-6 text-center text-muted-foreground">Chưa có thực nghiệm nào. Sang tab "Chạy thực nghiệm" để tạo.</CardContent></Card>;

  return (
    <Card className="overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Tên</TableHead>
            <TableHead>Loại</TableHead>
            <TableHead>Phương án</TableHead>
            <TableHead>Model</TableHead>
            <TableHead>Trạng thái</TableHead>
            <TableHead className="min-w-40">Tiến độ</TableHead>
            <TableHead>Tạo lúc</TableHead>
            <TableHead className="text-right" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {(list ?? []).map((e) => {
            const pct = e.plannedRuns ? ((e.completedRuns + e.failedRuns) / e.plannedRuns) * 100 : 0;
            return (
              <TableRow key={e.id}>
                <TableCell className="font-medium">
                  <Button asChild variant="link" className="h-auto p-0"><Link to={`/experiments/${e.id}`}>{e.name}</Link></Button>
                </TableCell>
                <TableCell>{e.kind === "accuracy" ? "Độ chính xác" : "Độ ổn định"}</TableCell>
                <TableCell><div className="flex gap-1">{e.plans.map((p) => <Badge key={p} variant="outline">{p}</Badge>)}</div></TableCell>
                <TableCell className="max-w-48 truncate text-xs" title={e.model}>{e.model}</TableCell>
                <TableCell><ExperimentStatusBadge e={e} /></TableCell>
                <TableCell>
                  <Progress value={pct} />
                  <div className="mt-1 text-xs text-muted-foreground">
                    {e.completedRuns}/{e.plannedRuns}{e.failedRuns > 0 && <span className="text-destructive"> ({e.failedRuns} lỗi)</span>}
                  </div>
                </TableCell>
                <TableCell className="text-xs">{formatDateTime(e.createdAt)}</TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    <Button asChild size="sm" variant="outline"><Link to={`/experiments/${e.id}`}><Eye />Xem</Link></Button>
                    {isActive(e.status) && (
                      <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => void act(e.id, cancelExperiment, "Đã huỷ thực nghiệm")}>
                        <XCircle />Huỷ
                      </Button>
                    )}
                    {!isActive(e.status) && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="sm" variant="outline" className="text-destructive hover:text-destructive"><Trash2 />Xoá</Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Xoá thực nghiệm "{e.name}"?</AlertDialogTitle>
                            <AlertDialogDescription>Toàn bộ kết quả chấm của thực nghiệm sẽ bị xoá. Không thể hoàn tác.</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Huỷ</AlertDialogCancel>
                            <AlertDialogAction variant="destructive" onClick={() => void act(e.id, deleteExperiment, "Đã xoá thực nghiệm")}>Xoá</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Card>
  );
}
