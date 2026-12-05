import type { SubmissionStatus, Verdict } from "@code-arena/shared";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const LABEL: Record<Verdict, string> = {
  AC: "Đạt (AC)",
  WA: "Sai kết quả (WA)",
  TLE: "Quá thời gian (TLE)",
  MLE: "Quá bộ nhớ (MLE)",
  RE: "Lỗi khi chạy (RE)",
  CE: "Lỗi biên dịch (CE)",
};

const TONE: Record<Verdict, string> = {
  AC: "bg-emerald-100 text-emerald-800",
  WA: "bg-red-100 text-red-800",
  TLE: "bg-amber-100 text-amber-800",
  MLE: "bg-amber-100 text-amber-800",
  RE: "bg-violet-100 text-violet-800",
  CE: "bg-zinc-200 text-zinc-700",
};

/** Overall / per-test verdict. `short` shows only the code (AC, WA...). */
export function VerdictBadge({ verdict, short = false, className }: { verdict: Verdict; short?: boolean; className?: string }) {
  return (
    <Badge variant="outline" title={LABEL[verdict]} className={cn("border-transparent font-semibold", TONE[verdict], className)}>
      {short ? verdict : LABEL[verdict]}
    </Badge>
  );
}

/** Submission status: pending / running / system error, or the verdict once judged. */
export function SubmissionStatusBadge({
  status,
  verdict,
  className,
}: {
  status: SubmissionStatus;
  verdict: Verdict | null;
  className?: string;
}) {
  if (status === "judged" && verdict) return <VerdictBadge verdict={verdict} className={className} />;
  if (status === "error") return <Badge variant="destructive" className={className}>Lỗi hệ thống</Badge>;
  if (status === "judged") return <Badge variant="secondary" className={className}>Đã chấm</Badge>;
  return (
    <Badge variant="outline" className={cn("border-transparent bg-sky-100 text-sky-800", className)}>
      <Loader2 className="animate-spin" />
      {status === "queued" ? "Đang chờ" : "Đang chạy test"}
    </Badge>
  );
}
