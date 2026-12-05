import type { AssignmentSummary } from "@code-arena/shared";
import { Badge } from "@/components/ui/badge";
import { GRADING_LABEL, GRADING_VARIANT } from "@/lib/teacherApi";

export function GradingBadge({ status }: { status: AssignmentSummary["gradingStatus"] }) {
  return <Badge variant={GRADING_VARIANT[status]}>{GRADING_LABEL[status]}</Badge>;
}
