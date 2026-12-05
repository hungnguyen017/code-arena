import type { RiskLevel } from "@code-arena/shared";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const RISK: Record<RiskLevel, { label: string; tone: string }> = {
  low: { label: "Thấp", tone: "bg-emerald-100 text-emerald-800" },
  medium: { label: "Trung bình", tone: "bg-amber-100 text-amber-800" },
  high: { label: "Cao", tone: "bg-red-100 text-red-800" },
};

export function SimilarityBadge({ risk, className }: { risk: RiskLevel; className?: string }) {
  const r = RISK[risk];
  return <Badge variant="outline" className={cn("border-transparent font-semibold", r.tone, className)}>{r.label}</Badge>;
}

export const formatPercent = (v: number) => `${Math.round(v)}%`;
