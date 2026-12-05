import type { ExperimentStatus, ExperimentSummary } from "@code-arena/shared";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { hhmm } from "../../lib/experimentsApi";

export function ExperimentStatusBadge({ e }: { e: Pick<ExperimentSummary, "status" | "resumeAt"> }) {
  const s: ExperimentStatus = e.status;
  if (s === "running" || s === "queued")
    return (
      <Badge variant="outline" className="border-transparent bg-sky-100 text-sky-800">
        <Loader2 className="animate-spin" />
        {s === "queued" ? "Đang chờ" : "Đang chạy"}
      </Badge>
    );
  if (s === "paused_rate_limit")
    return (
      <Badge variant="outline" className="border-transparent bg-amber-100 text-amber-800">
        Tạm dừng - hết lượt gọi{e.resumeAt ? `, tiếp lúc ${hhmm(e.resumeAt)}` : ""}
      </Badge>
    );
  if (s === "done") return <Badge variant="outline" className="border-transparent bg-emerald-100 text-emerald-800">Xong</Badge>;
  if (s === "failed") return <Badge variant="destructive">Lỗi</Badge>;
  return <Badge variant="secondary">Đã huỷ</Badge>;
}
