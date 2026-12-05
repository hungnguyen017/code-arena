import { useEffect, useMemo, useRef, useState } from "react";
import type { DatasetAssignment, DatasetItem, SubmissionDetail } from "@code-arena/shared";
import { toast } from "sonner";
import { CodeEditor } from "@/components/CodeEditor";
import { VerdictBadge } from "@/components/VerdictBadge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage, request } from "../../lib/api";
import { saveGroundTruth } from "../../lib/experimentsApi";

const num = (v: string | undefined) => parseFloat(v ?? "");
const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);

export function GroundTruthDialog({
  item, assignment, nextItem, onClose, onSaved, onNext,
}: {
  item: DatasetItem | null;
  assignment: DatasetAssignment | undefined;
  /** Next submission without a ground-truth score (excluding the current one). */
  nextItem: DatasetItem | null;
  onClose: () => void;
  onSaved: (it: DatasetItem) => void;
  onNext: (it: DatasetItem) => void;
}) {
  const [detail, setDetail] = useState<SubmissionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const first = useRef<HTMLInputElement | null>(null);
  const rubric = assignment?.rubric ?? [];

  useEffect(() => {
    if (!item) return;
    setDetail(null);
    setError(null);
    setVals(Object.fromEntries(rubric.map((c) => [c.key, item.groundTruth?.[c.key] != null ? String(item.groundTruth[c.key]) : ""])));
    let live = true;
    request<SubmissionDetail>(`/submissions/${item.submissionId}`).then(
      (d) => live && setDetail(d),
      (e) => live && setError(errorMessage(e)),
    );
    const t = setTimeout(() => first.current?.focus(), 300);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.submissionId]);

  const total = useMemo(
    () => rubric.reduce((s, c) => s + (Number.isFinite(num(vals[c.key])) ? num(vals[c.key]) : 0), 0),
    [rubric, vals],
  );
  const complete = rubric.length > 0 && rubric.every((c) => Number.isFinite(num(vals[c.key])));

  async function save(goNext: boolean) {
    if (!item || !complete) return;
    setSaving(true);
    try {
      const scores = Object.fromEntries(rubric.map((c) => [c.key, clamp(num(vals[c.key]), c.maxPoints)]));
      const saved = await saveGroundTruth(item.submissionId, { scores });
      toast.success(`Đã lưu điểm chuẩn cho ${item.label}: ${saved.groundTruthTotal ?? "-"}`);
      onSaved(saved);
      if (goNext && nextItem) onNext(nextItem);
      else onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  const m = detail?.metrics;
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>Chấm tay: {item?.label}</DialogTitle>
          <DialogDescription>
            {assignment?.code} - {assignment?.title}. Điểm chuẩn do giảng viên tự chấm, không dùng AI.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 md:grid-cols-[1fr_320px]">
          <div className="flex min-w-0 flex-col gap-3">
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
            {!detail && !error && <Skeleton className="h-80 w-full" />}
            {detail && (
              <>
                <CodeEditor value={detail.sourceCode} language={detail.language} readOnly height={340} />
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {detail.verdict && <VerdictBadge verdict={detail.verdict} />}
                  <span>Qua {detail.passed}/{detail.total} test</span>
                  {detail.tests.map((t, i) => <VerdictBadge key={i} verdict={t.verdict} short />)}
                </div>
                {detail.compileError && (
                  <pre className="max-h-32 overflow-auto rounded-md bg-muted p-2 font-mono text-xs text-destructive">{detail.compileError}</pre>
                )}
                {m && (
                  <div className="text-sm text-muted-foreground">
                    <div>
                      {m.sloc} dòng code, {m.commentLines} dòng chú thích, lồng sâu tối đa {m.maxNestingDepth}, {m.functionCount} hàm (dài nhất {m.longestFunctionLines} dòng)
                    </div>
                    {m.styleIssues.length > 0 && (
                      <ul className="mt-1 list-disc pl-5">
                        {m.styleIssues.slice(0, 6).map((s, i) => <li key={i}>dòng {s.line}: {s.message}</li>)}
                      </ul>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => { e.preventDefault(); void save(false); }}
          >
            {rubric.map((c, i) => (
              <div key={c.id} className="flex flex-col gap-1">
                <Label htmlFor={`gt-${c.key}`} className="flex justify-between">
                  <span>{c.name}</span>
                  <span className="text-muted-foreground">tối đa {c.maxPoints}</span>
                </Label>
                <Input
                  id={`gt-${c.key}`}
                  ref={i === 0 ? first : undefined}
                  type="number"
                  step={0.25}
                  min={0}
                  max={c.maxPoints}
                  inputMode="decimal"
                  value={vals[c.key] ?? ""}
                  onChange={(e) => setVals((v) => ({ ...v, [c.key]: e.target.value }))}
                />
                {c.description && <p className="text-xs text-muted-foreground">{c.description}</p>}
              </div>
            ))}
            <div className="flex items-center justify-between rounded-md border bg-muted/40 px-3 py-2">
              <span className="text-sm">Tổng điểm</span>
              <Badge variant="secondary" className="text-base">{total.toFixed(2)} / 10</Badge>
            </div>
            <DialogFooter className="flex-col gap-2 sm:flex-col">
              <Button type="submit" disabled={!complete || saving}>Lưu</Button>
              <Button type="button" variant="secondary" disabled={!complete || saving || !nextItem} onClick={() => void save(true)}>
                Lưu & bài tiếp
              </Button>
            </DialogFooter>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}
