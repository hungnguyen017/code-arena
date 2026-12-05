import type { AssignmentSummary } from "@code-arena/shared";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { SubmissionStatusBadge } from "@/components/VerdictBadge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { LanguageBadges } from "@/components/LanguageBadges";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api";
import { formatDeadline, listAssignments } from "@/lib/studentApi";

export function StudentAssignmentsPage() {
  const [items, setItems] = useState<AssignmentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAssignments().then(setItems, (e) => setError(errorMessage(e)));
  }, []);

  if (error)
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );

  return (
    <div className="grid gap-4">
      <h2 className="text-xl font-semibold">Bài tập</h2>
      {!items ? (
        <div className="grid gap-3">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}
        </div>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa có bài tập nào.</p>
      ) : (
        <div className="grid gap-3">
          {items.map((a) => {
            const d = formatDeadline(a.deadlineAt);
            return (
              <Link key={a.id} to={`/assignments/${a.id}`} className="block">
                <Card className="py-0 transition-colors hover:border-primary/50 hover:bg-accent/30">
                  <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4">
                    <span className="w-24 font-mono text-sm text-muted-foreground">{a.code}</span>
                    <span className="min-w-48 flex-1 font-medium">{a.title}</span>
                    <LanguageBadges languages={a.languages} />
                    <span className="flex w-56 flex-col items-start gap-0.5 text-sm">
                      {d.past ? (
                        <>
                          <Badge variant="destructive">Đã hết hạn</Badge>
                          <span className="text-xs text-muted-foreground">{d.text}</span>
                        </>
                      ) : (
                        <span>Hạn nộp: {d.text}</span>
                      )}
                    </span>
                    <span className="w-24 text-sm text-muted-foreground">Đã nộp: {a.submissionCount}</span>
                    <span className="flex w-40 justify-end">
                      {a.myLatest ? (
                        <SubmissionStatusBadge status={a.myLatest.status} verdict={a.myLatest.verdict} />
                      ) : (
                        <Badge variant="outline" className="text-muted-foreground">Chưa nộp</Badge>
                      )}
                    </span>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
