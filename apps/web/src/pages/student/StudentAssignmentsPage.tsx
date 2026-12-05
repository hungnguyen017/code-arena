import type { AssignmentSummary } from "@code-arena/shared";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { SubmissionStatusBadge } from "../../components/VerdictBadge";
import { errorMessage } from "../../lib/api";
import { formatDeadline, listAssignments } from "../../lib/studentApi";

export function StudentAssignmentsPage() {
  const [items, setItems] = useState<AssignmentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAssignments().then(setItems, (e) => setError(errorMessage(e)));
  }, []);

  if (error) return <p className="error">{error}</p>;
  if (!items) return <p className="muted">Đang tải…</p>;

  return (
    <div>
      <h2 className="mb-4 text-xl font-semibold">Bài tập</h2>
      {items.length === 0 ? (
        <p className="muted">Chưa có bài tập nào.</p>
      ) : (
        <div className="grid gap-3">
          {items.map((a) => {
            const d = formatDeadline(a.deadlineAt);
            return (
              <Link
                key={a.id}
                to={`/assignments/${a.id}`}
                className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-gray-300 bg-white px-5 py-4 text-inherit no-underline hover:border-blue-400 hover:shadow-sm"
              >
                <span className="w-24 font-mono text-sm text-gray-500">{a.code}</span>
                <span className="min-w-48 flex-1 font-medium">{a.title}</span>
                <span className="rounded bg-gray-100 px-2 py-0.5 text-xs">{a.language === "cpp" ? "C++" : "Python"}</span>
                <span className="w-56 text-sm">
                  Hạn nộp:{" "}
                  {d.past ? <span className="font-medium text-red-600">Đã hết hạn</span> : d.text}
                  {d.past && <span className="block text-xs text-gray-500">{d.text}</span>}
                </span>
                <span className="w-24 text-sm text-gray-600">Đã nộp: {a.submissionCount}</span>
                <span className="w-40 text-right">
                  {a.myLatest ? (
                    <SubmissionStatusBadge status={a.myLatest.status} verdict={a.myLatest.verdict} />
                  ) : (
                    <span className="text-xs text-gray-400">Chưa nộp</span>
                  )}
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
