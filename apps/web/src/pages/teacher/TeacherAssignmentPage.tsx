import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { AssignmentDetail, SubmissionListItem } from "@code-arena/shared";
import { SubmissionStatusBadge } from "../../components/VerdictBadge";
import { errorMessage } from "../../lib/api";
import {
  GRADING_CLASS, GRADING_LABEL, LANGUAGE_LABEL, deleteAssignment, formatDateTime, getAssignment, listSubmissions,
} from "../../lib/teacherApi";

export function TeacherAssignmentPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [a, setA] = useState<AssignmentDetail | null>(null);
  const [subs, setSubs] = useState<SubmissionListItem[] | null>(null);
  const [onlyLatest, setOnlyLatest] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getAssignment(id).then(setA, (e) => setError(errorMessage(e)));
  }, [id]);

  const loadSubs = useCallback(() => {
    listSubmissions(id).then(setSubs, (e) => setError(errorMessage(e)));
  }, [id]);

  useEffect(loadSubs, [loadSubs]);

  const pending = subs?.some((s) => s.status === "queued" || s.status === "running") ?? false;
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(loadSubs, 5000);
    return () => clearInterval(t);
  }, [pending, loadSubs]);

  async function onDelete() {
    if (!a || !confirm(`Xoá bài tập "${a.code} - ${a.title}"? Mọi bài nộp sẽ bị xoá theo.`)) return;
    try {
      await deleteAssignment(a.id);
      navigate("/");
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  if (!a) return error ? <p className="error">{error}</p> : <p className="muted">Đang tải...</p>;

  const samples = a.testCases.filter((t) => t.isSample).length;
  const hidden = a.testCases.length - samples;
  const shown = (subs ?? []).filter((s) => !onlyLatest || s.isLatest);

  return (
    <div className="flex flex-col gap-3">
      {error && <p className="error">{error}</p>}
      <div className="card p-5!">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 style={{ margin: 0 }}>{a.code} - {a.title}</h2>
            <span className={`rounded-full px-2 py-0.5 text-xs ${GRADING_CLASS[a.gradingStatus]}`}>{GRADING_LABEL[a.gradingStatus]}</span>
          </div>
          <div className="actions">
            <Link to={`/assignments/${a.id}/edit`} className="btn">Sửa</Link>
            <button type="button" className="btn text-red-600 hover:bg-red-50" onClick={onDelete}>Xoá</button>
          </div>
        </div>
        <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 my-4 [&_dt]:text-sm [&_dt]:text-gray-500 [&_dd]:m-0">
          <dt>Ngôn ngữ</dt><dd>{LANGUAGE_LABEL[a.language]}</dd>
          <dt>Giới hạn</dt><dd>{a.timeLimitMs} ms, {a.memoryLimitMb} MB</dd>
          <dt>Hạn nộp</dt><dd>{formatDateTime(a.deadlineAt)}</dd>
          <dt>Test</dt><dd>{a.testCases.length} ({samples} mẫu, {hidden} ẩn)</dd>
          <dt>Rubric</dt>
          <dd>
            <ul className="m-0 pl-4.5 list-disc">
              {a.rubric.map((c) => (
                <li key={c.id}>
                  <b>{c.name}</b> ({c.maxPoints} điểm)
                  {c.description && <span className="muted"> - {c.description}</span>}
                </li>
              ))}
            </ul>
          </dd>
        </dl>
        <h4>Đề bài</h4>
        <pre className="whitespace-pre-wrap bg-gray-50 border border-gray-300 rounded-md p-3 m-0 max-h-120 overflow-auto font-sans">{a.statementMd}</pre>
      </div>

      <div className="flex items-center justify-between gap-3" style={{ marginTop: 24 }}>
        <h3 style={{ margin: 0 }}>Bài nộp</h3>
        <label className="checkbox">
          <input type="checkbox" checked={onlyLatest} onChange={(e) => setOnlyLatest(e.target.checked)} />
          Chỉ hiện bài mới nhất
        </label>
      </div>
      {!subs && <p className="muted">Đang tải...</p>}
      {subs && shown.length === 0 && <div className="card text-center p-6!"><p className="muted">Chưa có bài nộp.</p></div>}
      {shown.length > 0 && (
        <div className="card p-0! overflow-x-auto">
          <table className="w-full border-collapse text-left [&_th]:bg-gray-50 [&_th]:px-3.5 [&_th]:py-2.5 [&_th]:text-xs [&_th]:font-semibold [&_th]:text-gray-500 [&_td]:border-t [&_td]:border-gray-200 [&_td]:px-3.5 [&_td]:py-2.5 [&_a]:text-blue-600 [&_a:hover]:underline [&_.num]:text-right">
            <thead>
              <tr><th>Sinh viên</th><th>Thời gian nộp</th><th>Trạng thái</th><th className="num">Đạt / Tổng</th><th></th></tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.id}>
                  <td>
                    <Link to={`/submissions/${s.id}`}>{s.student.name}</Link>
                    <div className="muted small">{s.student.email}</div>
                  </td>
                  <td>{formatDateTime(s.createdAt)}</td>
                  <td><SubmissionStatusBadge status={s.status} verdict={s.verdict} /></td>
                  <td className="num">{s.passed}/{s.total}</td>
                  <td>{s.isLatest && <span className="badge">mới nhất</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
