import type { AssignmentGradingState } from "@code-arena/shared";
import { LoaderCircle, Sparkles } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

const SCAN_LABEL: Record<string, string> = {
  processing: "Nhóm 1.1 đang quét tương đồng…",
  done: "Quét tương đồng xong, AI đang chấm…",
  failed: "Quét tương đồng thất bại",
};

export function GradeButton({ state, starting, onStart }: { state: AssignmentGradingState | null; starting: boolean; onStart: () => void }) {
  const grading = state?.gradingStatus === "grading";
  const graded = state?.gradingStatus === "graded";
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button disabled={grading || starting}>
          {grading || starting ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
          {graded ? "Chấm lại" : "Chấm bài"}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{graded ? "Chấm lại bài tập?" : "Chấm bài tập?"}</AlertDialogTitle>
          <AlertDialogDescription>
            Gửi tất cả bài mới nhất sang Nhóm 1.1 để quét tương đồng, sau đó AI chấm theo rubric.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Huỷ</AlertDialogCancel>
          <AlertDialogAction onClick={onStart}>Bắt đầu</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function GradingProgress({ state }: { state: AssignmentGradingState }) {
  const pct = state.total > 0 ? (state.graded / state.total) * 100 : 0;
  return (
    <div className="grid gap-1.5 rounded-md border bg-muted/40 p-3 text-sm">
      <div className="flex items-center gap-2">
        <LoaderCircle className="size-4 animate-spin" />
        <span>{state.scan ? (SCAN_LABEL[state.scan.status] ?? `Quét: ${state.scan.status}`) : "Đang khởi động…"}</span>
      </div>
      <Progress value={pct} />
      <span className="text-xs text-muted-foreground">Đã chấm {state.graded}/{state.total} bài</span>
    </div>
  );
}
