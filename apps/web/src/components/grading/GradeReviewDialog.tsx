import type { GradeView } from "@code-arena/shared";
import { CircleCheck, Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api";
import { updateGrade } from "@/lib/teacherApi";

/** Teacher's Approve + Edit score button. */
export function GradeReviewActions({ submissionId, grade, onChanged }: { submissionId: string; grade: GradeView; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [score, setScore] = useState(String(grade.finalScore));
  const [note, setNote] = useState(grade.teacherNote ?? "");

  async function run(body: Parameters<typeof updateGrade>[1], okMsg: string) {
    setBusy(true);
    try {
      await updateGrade(submissionId, body);
      toast.success(okMsg);
      setOpen(false);
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const n = Number(score);
  const valid = score.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 10;

  return (
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy || grade.reviewStatus === "approved"} onClick={() => run({ action: "approve" }, "Đã duyệt điểm")}>
        <CircleCheck />Duyệt
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild><Button variant="outline"><Pencil />Sửa điểm</Button></DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sửa điểm</DialogTitle>
            <DialogDescription>Điểm AI đề xuất: {grade.aiTotalScore}/{grade.maxScore}.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="teacher-score">Điểm (0–10)</Label>
              <Input id="teacher-score" type="number" min={0} max={10} step={0.25} value={score} onChange={(e) => setScore(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="teacher-note">Ghi chú</Label>
              <Textarea id="teacher-note" rows={4} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Lý do chỉnh điểm (tuỳ chọn)" />
            </div>
          </div>
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">Huỷ</Button></DialogClose>
            <Button disabled={busy || !valid} onClick={() => run({ action: "override", teacherScore: n, teacherNote: note.trim() || null }, "Đã cập nhật điểm")}>
              Lưu
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
