import type { ReviewStatus } from "@code-arena/shared";
import { CircleCheck, Flag, Pencil, Bot } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export function ReviewStatusBadge({ status }: { status: ReviewStatus }) {
  switch (status) {
    case "auto":
      return <Badge variant="secondary"><Bot />Tự động</Badge>;
    case "pending_review":
      return <Badge variant="destructive"><Flag />Chờ duyệt</Badge>;
    case "approved":
      return <Badge variant="default"><CircleCheck />Đã duyệt</Badge>;
    case "overridden":
      return <Badge variant="outline"><Pencil />GV sửa điểm</Badge>;
  }
}
