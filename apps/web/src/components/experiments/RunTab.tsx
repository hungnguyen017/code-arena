import { useEffect, useState } from "react";
import type { Dataset, ExperimentInput, GradingPlan, PublicSettings } from "@code-arena/shared";
import { Play, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage, getSettings } from "../../lib/api";
import { KIND_LABEL, PLAN_DESC, createExperiment } from "../../lib/experimentsApi";

const DAILY_QUOTA = 50;
const REQ_PER_RUN: Record<GradingPlan, number> = { A: 1, B: 1, C: 3 };
const ERRORS: Record<string, string> = {
  llm_not_configured: "Chưa cấu hình LLM trong Cài đặt.",
  experiment_running: "Đang có thực nghiệm khác chạy (dùng chung hạn mức LLM) — chờ xong hoặc huỷ trước.",
  missing_ground_truth: "Có bài chưa có điểm chuẩn.",
  no_items: "Không có bài phù hợp (cần điểm chuẩn / tập ổn định).",
};

export function RunTab({ dataset, onCreated }: { dataset: Dataset | null; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"accuracy" | "consistency">("accuracy");
  const [plans, setPlans] = useState<GradingPlan[]>(["A", "B", "C"]);
  const [repeats, setRepeats] = useState(1);
  const [model, setModel] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getSettings().then((s: PublicSettings) => setDefaultModel(s.llm.experimentModel || s.llm.gradingModel), () => {});
  }, []);

  const items = (dataset?.items ?? []).filter((i) => (kind === "accuracy" ? i.groundTruth : i.inConsistencySet));
  const runs = items.length * plans.length * repeats;
  const requests = items.length * repeats * plans.reduce((s, p) => s + REQ_PER_RUN[p], 0);
  const days = Math.ceil(requests / DAILY_QUOTA);

  function changeKind(k: "accuracy" | "consistency") {
    setKind(k);
    setRepeats(k === "consistency" ? 5 : 1);
  }
  const togglePlan = (p: GradingPlan, on: boolean) =>
    setPlans((cur) => (on ? [...cur, p].sort() : cur.filter((x) => x !== p)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const body: ExperimentInput = { name: name.trim(), kind, plans, repeats, ...(model.trim() ? { model: model.trim() } : {}) };
      await createExperiment(body);
      toast.success("Đã tạo thực nghiệm");
      setName("");
      onCreated();
    } catch (err) {
      const raw = errorMessage(err);
      toast.error(ERRORS[raw] ?? raw);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="max-w-3xl">
      <CardHeader>
        <CardTitle>Chạy thực nghiệm mới</CardTitle>
        <CardDescription>So sánh các phương án chấm của AI trên bộ dữ liệu.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Label htmlFor="exp-name">Tên thực nghiệm</Label>
            <Input id="exp-name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ví dụ: So sánh A/B/C lần 1" />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Loại thực nghiệm</Label>
            <Select value={kind} onValueChange={(v) => changeKind(v as "accuracy" | "consistency")}>
              <SelectTrigger className="w-full max-w-md"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(KIND_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Phương án</Label>
            {(["A", "B", "C"] as const).map((p) => (
              <div key={p} className="flex items-start gap-2">
                <Checkbox id={`plan-${p}`} className="mt-0.5" checked={plans.includes(p)} onCheckedChange={(v) => togglePlan(p, v === true)} />
                <Label htmlFor={`plan-${p}`} className="flex-col items-start gap-0 font-normal">
                  <span className="font-medium">Phương án {p}</span>
                  <span className="text-muted-foreground">{PLAN_DESC[p]}</span>
                </Label>
              </div>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="exp-repeats">Số lần lặp</Label>
              <Input id="exp-repeats" type="number" min={1} max={10} value={repeats} onChange={(e) => setRepeats(Math.min(10, Math.max(1, parseInt(e.target.value) || 1)))} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="exp-model">Model</Label>
              <Input id="exp-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder={defaultModel || "Mặc định trong Cài đặt"} />
            </div>
          </div>

          <div className="rounded-md border bg-muted/40 p-3 text-sm">
            <div>Số bài phù hợp: <b>{items.length}</b> ({kind === "accuracy" ? "đã có điểm chuẩn" : "thuộc tập ổn định"})</div>
            <div>Số lượt chấm = {items.length} bài x {plans.length} phương án x {repeats} lần = <b>{runs}</b></div>
            <div>Ước tính lượt gọi LLM (A, B: 1/lượt; C: khoảng 3/lượt) = <b>~{requests}</b></div>
          </div>
          {requests > DAILY_QUOTA && (
            <Alert>
              <TriangleAlert />
              <AlertTitle>Vượt hạn mức 50 lượt gọi/ngày</AlertTitle>
              <AlertDescription>
                Model miễn phí giới hạn {DAILY_QUOTA} lượt/ngày; thực nghiệm sẽ tự tạm dừng khi hết lượt và chạy tiếp sau, ước tính cần khoảng {days} ngày.
              </AlertDescription>
            </Alert>
          )}
          <div>
            <Button type="submit" disabled={busy || !name.trim() || plans.length === 0 || items.length === 0}>
              <Play />Bắt đầu chạy
            </Button>
            {items.length === 0 && dataset && (
              <span className="ml-3 text-sm text-muted-foreground">Chưa có bài phù hợp, hãy chấm tay hoặc chọn tập ổn định trước.</span>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
