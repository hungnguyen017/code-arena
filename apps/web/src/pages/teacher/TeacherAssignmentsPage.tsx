import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Plus } from "lucide-react";
import type { AssignmentSummary } from "@code-arena/shared";
import { LanguageBadges } from "@/components/LanguageBadges";
import { Badge } from "@/components/ui/badge";
import { GradingBadge } from "@/components/teacher/GradingBadge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { errorMessage } from "../../lib/api";
import { isDatasetAssignment } from "../../lib/experimentsApi";
import { formatDateTime, listAssignments } from "../../lib/teacherApi";

export function TeacherAssignmentsPage() {
  const [items, setItems] = useState<AssignmentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAssignments().then(setItems, (e) => setError(errorMessage(e)));
  }, []);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold tracking-tight">Bài tập</h2>
        <Button asChild>
          <Link to="/assignments/new"><Plus />Tạo bài tập</Link>
        </Button>
      </div>
      {error && (
        <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
      )}
      {!items && !error && (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      )}
      {items && items.length === 0 && (
        <Card>
          <CardContent className="py-6 text-center text-muted-foreground">
            Chưa có bài tập nào. Hãy tạo bài tập đầu tiên.
          </CardContent>
        </Card>
      )}
      {items && items.length > 0 && (
        <Card className="py-0 overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Mã</TableHead>
                <TableHead>Tiêu đề</TableHead>
                <TableHead>Ngôn ngữ</TableHead>
                <TableHead>Hạn nộp</TableHead>
                <TableHead className="text-right">Số test</TableHead>
                <TableHead className="text-right">SV đã nộp</TableHead>
                <TableHead>Trạng thái chấm</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <Button asChild variant="link" className="h-auto p-0 font-semibold">
                      <Link to={`/assignments/${a.id}`}>{a.code}</Link>
                    </Button>
                  </TableCell>
                  <TableCell>
                    <Button asChild variant="link" className="h-auto p-0">
                      <Link to={`/assignments/${a.id}`}>{a.title}</Link>
                    </Button>
                    {isDatasetAssignment(a) && <Badge variant="secondary" className="ml-2">Dữ liệu thực nghiệm</Badge>}
                  </TableCell>
                  <TableCell><LanguageBadges languages={a.languages} /></TableCell>
                  <TableCell>{formatDateTime(a.deadlineAt)}</TableCell>
                  <TableCell className="text-right">{a.testCaseCount}</TableCell>
                  <TableCell className="text-right">{a.submissionCount}</TableCell>
                  <TableCell><GradingBadge status={a.gradingStatus} /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}
