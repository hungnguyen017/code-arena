import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { AssignmentSummary } from "@code-arena/shared";
import { errorMessage } from "../../lib/api";
import { GRADING_CLASS, GRADING_LABEL, LANGUAGE_LABEL, formatDateTime, listAssignments } from "../../lib/teacherApi";

export function TeacherAssignmentsPage() {
  const [items, setItems] = useState<AssignmentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAssignments().then(setItems, (e) => setError(errorMessage(e)));
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2>Bài tập</h2>
        <Link to="/assignments/new" className="btn btn-primary">Tạo bài tập</Link>
      </div>
      {error && <p className="error">{error}</p>}
      {!items && !error && <p className="muted">Đang tải...</p>}
      {items && items.length === 0 && (
        <div className="card text-center p-6!">
          <p className="muted">Chưa có bài tập nào. Hãy tạo bài tập đầu tiên.</p>
        </div>
      )}
      {items && items.length > 0 && (
        <div className="card p-0! overflow-x-auto">
          <table className="w-full border-collapse text-left [&_th]:bg-gray-50 [&_th]:px-3.5 [&_th]:py-2.5 [&_th]:text-xs [&_th]:font-semibold [&_th]:text-gray-500 [&_td]:border-t [&_td]:border-gray-200 [&_td]:px-3.5 [&_td]:py-2.5 [&_a]:text-blue-600 [&_a:hover]:underline [&_.num]:text-right">
            <thead>
              <tr>
                <th>Mã</th><th>Tiêu đề</th><th>Ngôn ngữ</th><th>Hạn nộp</th>
                <th className="num">Số test</th><th className="num">SV đã nộp</th><th>Trạng thái chấm</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id}>
                  <td><Link to={`/assignments/${a.id}`}><b>{a.code}</b></Link></td>
                  <td><Link to={`/assignments/${a.id}`}>{a.title}</Link></td>
                  <td>{LANGUAGE_LABEL[a.language]}</td>
                  <td>{formatDateTime(a.deadlineAt)}</td>
                  <td className="num">{a.testCaseCount}</td>
                  <td className="num">{a.submissionCount}</td>
                  <td><span className={`rounded-full px-2 py-0.5 text-xs ${GRADING_CLASS[a.gradingStatus]}`}>{GRADING_LABEL[a.gradingStatus]}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
