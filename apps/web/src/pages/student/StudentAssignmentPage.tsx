import type { AssignmentDetail, RunResult, SubmissionListItem } from "@code-arena/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CodeEditor } from "../../components/CodeEditor";
import { CodeTestTable, CompileErrorBox } from "../../components/CodeTestResults";
import { Markdown } from "../../components/Markdown";
import { SubmissionStatusBadge } from "../../components/VerdictBadge";
import { ApiError, errorMessage } from "../../lib/api";
import { formatDeadline, getAssignment, getSubmission, listSubmissions, runSamples, submitCode } from "../../lib/studentApi";

const card = "rounded-xl border border-gray-300 bg-white p-5";
const mono = "overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2 font-mono text-xs";

export function StudentAssignmentPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [a, setA] = useState<AssignmentDetail | null>(null);
  const [history, setHistory] = useState<SubmissionListItem[]>([]);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState<"run" | "submit" | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const draftKey = `code-arena:draft:${id}`;

  useEffect(() => {
    let cancelled = false;
    setA(null);
    setCode(null);
    setResult(null);
    (async () => {
      try {
        const [detail, subs] = await Promise.all([getAssignment(id), listSubmissions(id).catch(() => [])]);
        if (cancelled) return;
        setA(detail);
        setHistory(subs);
        const draft = localStorage.getItem(draftKey);
        if (draft !== null) return setCode(draft);
        if (subs[0]) {
          const s = await getSubmission(subs[0].id).catch(() => null);
          if (cancelled) return;
          if (s) return setCode(s.sourceCode);
        }
        setCode(detail.templateCode ?? "");
      } catch (e) {
        if (!cancelled) setError(errorMessage(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, draftKey]);

  const onChange = useCallback(
    (v: string) => {
      setCode(v);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => localStorage.setItem(draftKey, v), 500);
    },
    [draftKey],
  );

  if (error) return <p className="error">{error}</p>;
  if (!a || code === null) return <p className="muted">Đang tải…</p>;

  const d = formatDeadline(a.deadlineAt);
  const samples = a.testCases.filter((t) => t.isSample);

  async function run() {
    if (!a || !code?.trim()) return setActionError("Chưa có code để chạy.");
    setBusy("run");
    setActionError(null);
    try {
      setResult(await runSamples(a.id, code));
    } catch (e) {
      if (e instanceof ApiError && (e.body as { error?: string } | null)?.error === "no_sample_tests")
        setActionError("Bài này chưa có test mẫu để chạy thử.");
      else if (e instanceof ApiError && e.status === 502)
        setActionError(`Lỗi hệ thống chấm: ${(e.body as { message?: string } | null)?.message ?? ""}`);
      else setActionError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function submit() {
    if (!a || !code?.trim()) return setActionError("Chưa có code để nộp.");
    if (!window.confirm("Nộp bài? Bài nộp mới nhất sẽ được dùng để chấm.")) return;
    setBusy("submit");
    setActionError(null);
    try {
      const { id: sid } = await submitCode(a.id, code);
      window.clearTimeout(timer.current);
      localStorage.setItem(draftKey, code);
      navigate(`/submissions/${sid}`);
    } catch (e) {
      if (e instanceof ApiError && (e.body as { error?: string } | null)?.error === "deadline_passed")
        setActionError("Đã quá hạn nộp bài.");
      else setActionError(errorMessage(e));
      setBusy(null);
    }
  }

  return (
    <div>
      <Link to="/" className="text-sm text-blue-600 hover:underline">← Danh sách bài tập</Link>
      <h2 className="mb-4 mt-1 text-xl font-semibold">
        <span className="mr-2 font-mono text-base text-gray-500">{a.code}</span>
        {a.title}
      </h2>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <div className="grid gap-4">
          <section className={card}>
            <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-gray-600">
              <span>Ngôn ngữ: <b>{a.language === "cpp" ? "C++" : "Python"}</b></span>
              <span>Thời gian: <b>{a.timeLimitMs} ms</b></span>
              <span>Bộ nhớ: <b>{a.memoryLimitMb} MB</b></span>
              <span>
                Hạn nộp: <b className={d.past ? "text-red-600" : ""}>{d.past ? "Đã hết hạn" : d.text}</b>
              </span>
            </div>
            <Markdown>{a.statementMd}</Markdown>
          </section>
          {a.rubric.length > 0 && (
            <section className={card}>
              <h3 className="mb-2 font-semibold">Tiêu chí chấm</h3>
              <ul className="grid gap-2 text-sm">
                {a.rubric.map((c) => (
                  <li key={c.id} className="flex justify-between gap-4">
                    <span>
                      <b>{c.name}</b>
                      {c.description && <span className="block text-gray-500">{c.description}</span>}
                    </span>
                    <span className="whitespace-nowrap font-medium">{c.maxPoints} điểm</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className={card}>
            <h3 className="mb-2 font-semibold">Test mẫu</h3>
            {samples.length === 0 && <p className="muted">Không có test mẫu.</p>}
            <div className="grid gap-3">
              {samples.map((t, i) => (
                <div key={t.id}>
                  <div className="mb-1 text-xs font-medium text-gray-500">
                    Ví dụ {i + 1}
                    {t.note ? ` — ${t.note}` : ""}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 text-xs text-gray-500">Input</div>
                      <pre className={mono}>{t.input}</pre>
                    </div>
                    <div>
                      <div className="mb-1 text-xs text-gray-500">Output</div>
                      <pre className={mono}>{t.expectedOutput}</pre>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            {a.hiddenTestCount > 0 && <p className="mt-3 text-sm text-gray-500">+ {a.hiddenTestCount} test ẩn</p>}
          </section>
        </div>

        <div className="grid gap-4">
          <section className={card}>
            <CodeEditor value={code} onChange={onChange} language={a.language} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" className="btn" disabled={busy !== null} onClick={run}>
                {busy === "run" ? "Đang chạy…" : "Chạy thử (test mẫu)"}
              </button>
              <button type="button" className="btn btn-primary" disabled={busy !== null || d.past} onClick={submit}>
                {busy === "submit" ? "Đang nộp…" : "Nộp bài"}
              </button>
              {d.past && <span className="text-sm text-red-600">Đã hết hạn nộp</span>}
            </div>
            {actionError && <p className="error mt-3">{actionError}</p>}
            {result && (
              <div className="mt-4">
                <h3 className="mb-1 font-semibold">Kết quả chạy thử</h3>
                {result.compileError ? <CompileErrorBox text={result.compileError} /> : <CodeTestTable tests={result.tests} />}
              </div>
            )}
          </section>
          <section className={card}>
            <h3 className="mb-2 font-semibold">Lịch sử nộp bài</h3>
            {history.length === 0 ? (
              <p className="muted">Bạn chưa nộp bài nào.</p>
            ) : (
              <ul className="grid gap-1">
                {history.map((s) => (
                  <li key={s.id}>
                    <Link
                      to={`/submissions/${s.id}`}
                      className="flex items-center justify-between gap-3 rounded px-2 py-1.5 text-sm text-inherit no-underline hover:bg-gray-50"
                    >
                      <span>{new Date(s.createdAt).toLocaleString("vi-VN")}</span>
                      <span className="flex items-center gap-3">
                        <span className="text-gray-500">{s.passed}/{s.total}</span>
                        <SubmissionStatusBadge status={s.status} verdict={s.verdict} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
