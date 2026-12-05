import type { SubmissionDetail } from "@code-arena/shared";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { CodeEditor } from "../../components/CodeEditor";
import { CodeTestTable, CompileErrorBox } from "../../components/CodeTestResults";
import { SubmissionStatusBadge } from "../../components/VerdictBadge";
import { errorMessage } from "../../lib/api";
import { getSubmission } from "../../lib/studentApi";

const card = "rounded-xl border border-gray-300 bg-white p-5";

export function SubmissionPage() {
  const { id = "" } = useParams();
  const [s, setS] = useState<SubmissionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    setS(null);
    const load = async () => {
      try {
        const data = await getSubmission(id);
        if (cancelled) return;
        setS(data);
        setError(null);
        if (data.status === "queued" || data.status === "running") timer = window.setTimeout(load, 2000);
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      }
    };
    load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [id]);

  if (error) return <p className="error">{error}</p>;
  if (!s) return <p className="muted">Đang tải…</p>;

  const m = s.metrics;
  const pending = s.status === "queued" || s.status === "running";

  return (
    <div className="grid gap-4">
      <div>
        <Link to={`/assignments/${s.assignmentId}`} className="text-sm text-blue-600 hover:underline">← Về bài tập</Link>
        <div className={`${card} mt-2 flex flex-wrap items-center justify-between gap-4`}>
          <div className="grid gap-1 text-sm text-gray-600">
            <span>Sinh viên: <b className="text-gray-900">{s.student.name}</b> ({s.student.email})</span>
            <span>Nộp lúc: {new Date(s.createdAt).toLocaleString("vi-VN")}</span>
            {s.status === "judged" && <span>Đạt <b className="text-gray-900">{s.passed}/{s.total}</b> test</span>}
          </div>
          <div className="text-lg"><span className="[&_.verdict]:px-4 [&_.verdict]:py-1.5 [&_.verdict]:text-base"><SubmissionStatusBadge status={s.status} verdict={s.verdict} /></span></div>
        </div>
        {pending && <p className="muted mt-2">Đang chấm, trang sẽ tự cập nhật…</p>}
      </div>

      {s.errorMessage && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <b>Lỗi hệ thống:</b> {s.errorMessage}
        </div>
      )}
      {s.compileError && <CompileErrorBox text={s.compileError} />}

      {s.tests.length > 0 && (
        <section className={card}>
          <h3 className="mb-2 font-semibold">Kết quả từng test</h3>
          <CodeTestTable tests={s.tests} />
        </section>
      )}

      {m && (
        <section className={card}>
          <h3 className="mb-3 font-semibold">Chỉ số mã nguồn</h3>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {[
              ["Số dòng", m.loc],
              ["Dòng code", m.sloc],
              ["Dòng chú thích", m.commentLines],
              ["Độ sâu lồng nhau tối đa", m.maxNestingDepth],
              ["Số hàm", m.functionCount],
              ["Hàm dài nhất (dòng)", m.longestFunctionLines],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md bg-gray-50 p-3">
                <dt className="text-xs text-gray-500">{k}</dt>
                <dd className="text-lg font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          <h4 className="mb-1 mt-4 text-sm font-medium">Vấn đề về phong cách code</h4>
          {m.styleIssues.length === 0 ? (
            <p className="muted">Không phát hiện vấn đề.</p>
          ) : (
            <ul className="grid gap-1 text-sm">
              {m.styleIssues.map((i, idx) => (
                <li key={idx}><span className="mr-2 font-mono text-xs text-gray-500">dòng {i.line}</span>{i.message}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className={card}>
        <h3 className="mb-2 font-semibold">Mã nguồn</h3>
        <CodeEditor value={s.sourceCode} language={s.language} readOnly height={420} />
      </section>

      <section className={`${card} border-dashed bg-gray-50 text-gray-500`}>
        <h3 className="font-semibold">Nhận xét của AI</h3>
        <p className="text-sm">Nhận xét của AI — sẽ có sau khi giảng viên chấm.</p>
      </section>
    </div>
  );
}
