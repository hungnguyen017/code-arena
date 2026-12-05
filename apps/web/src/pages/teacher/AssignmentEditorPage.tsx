import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { RUBRIC_TOTAL, assignmentInputSchema, type AssignmentDetail, type Language } from "@code-arena/shared";
import { ApiError, errorMessage } from "../../lib/api";
import { createAssignment, getAssignment, updateAssignment } from "../../lib/teacherApi";

type TestRow = { key: number; id?: string; input: string; expectedOutput: string; isSample: boolean; note: string };
type CritRow = { key: number; id?: string; critKey: string; name: string; description: string; maxPoints: string };

let seq = 1;
const newTest = (isSample = false): TestRow => ({ key: seq++, input: "", expectedOutput: "", isSample, note: "" });
const newCrit = (critKey = "", name = "", description = "", maxPoints = "1"): CritRow => ({
  key: seq++, critKey, name, description, maxPoints,
});
const defaultRubric = () => [
  newCrit("correctness", "Đúng đắn", "Chương trình cho kết quả đúng trên các test.", "5"),
  newCrit("algorithm", "Tối ưu thuật toán", "Độ phức tạp và cách chọn thuật toán hợp lý.", "3"),
  newCrit("style", "Phong cách code", "Đặt tên, bố cục, dễ đọc, chú thích hợp lý.", "2"),
];

/** ISO -> giá trị cho input datetime-local (giờ địa phương). */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** datetime-local -> ISO có offset múi giờ. */
function toIsoOffset(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) return null;
  const [, y, mo, da, h, mi] = m.map(Number) as [number, number, number, number, number, number];
  const d = new Date(y, mo - 1, da, h, mi);
  const off = -d.getTimezoneOffset();
  const p = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const sign = off >= 0 ? "+" : "-";
  return `${local.slice(0, 16)}:00${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)}`;
}

export function AssignmentEditorPage() {
  const { id } = useParams();
  const editing = !!id;
  const navigate = useNavigate();

  const [loading, setLoading] = useState(editing);
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState<Language>("python");
  const [statementMd, setStatementMd] = useState("");
  const [templateCode, setTemplateCode] = useState("");
  const [referenceSolution, setReferenceSolution] = useState("");
  const [timeLimitMs, setTimeLimitMs] = useState("2000");
  const [memoryLimitMb, setMemoryLimitMb] = useState("256");
  const [deadline, setDeadline] = useState("");
  const [tests, setTests] = useState<TestRow[]>(() => [newTest()]);
  const [rubric, setRubric] = useState<CritRow[]>(defaultRubric);
  const [issues, setIssues] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!id) return;
    getAssignment(id).then(
      (a: AssignmentDetail) => {
        setCode(a.code); setTitle(a.title); setLanguage(a.language); setStatementMd(a.statementMd);
        setTemplateCode(a.templateCode ?? ""); setReferenceSolution(a.referenceSolution ?? "");
        setTimeLimitMs(String(a.timeLimitMs)); setMemoryLimitMb(String(a.memoryLimitMb));
        setDeadline(toLocalInput(a.deadlineAt));
        setTests(a.testCases.map((t) => ({
          key: seq++, id: t.id, input: t.input, expectedOutput: t.expectedOutput, isSample: t.isSample, note: t.note ?? "",
        })));
        setRubric(a.rubric.map((c) => ({
          key: seq++, id: c.id, critKey: c.key, name: c.name, description: c.description, maxPoints: String(c.maxPoints),
        })));
        setLoading(false);
      },
      (e) => { setIssues([errorMessage(e)]); setLoading(false); },
    );
  }, [id]);

  const patchTest = (key: number, p: Partial<TestRow>) => setTests((l) => l.map((t) => (t.key === key ? { ...t, ...p } : t)));
  const patchCrit = (key: number, p: Partial<CritRow>) => setRubric((l) => l.map((c) => (c.key === key ? { ...c, ...p } : c)));

  const total = rubric.reduce((s, c) => s + (Number(c.maxPoints) || 0), 0);
  const totalOk = Math.abs(total - RUBRIC_TOTAL) < 1e-6;
  const sampleCount = tests.filter((t) => t.isSample).length;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = assignmentInputSchema.safeParse({
      code: code.trim(),
      title: title.trim(),
      statementMd,
      language,
      templateCode: templateCode.trim() ? templateCode : null,
      referenceSolution: referenceSolution.trim() ? referenceSolution : null,
      timeLimitMs: Number(timeLimitMs),
      memoryLimitMb: Number(memoryLimitMb),
      deadlineAt: toIsoOffset(deadline),
      testCases: tests.map((t) => ({
        ...(t.id ? { id: t.id } : {}),
        input: t.input, expectedOutput: t.expectedOutput, isSample: t.isSample, note: t.note.trim() || null,
      })),
      rubric: rubric.map((c) => ({
        ...(c.id ? { id: c.id } : {}),
        key: c.critKey.trim(), name: c.name.trim(), description: c.description, maxPoints: Number(c.maxPoints),
      })),
    });
    if (!parsed.success) {
      setIssues(parsed.error.issues.map((i) => `${i.path.join(".") || "(chung)"}: ${i.message}`));
      return;
    }
    setIssues([]);
    setSaving(true);
    try {
      const saved = id ? await updateAssignment(id, parsed.data) : await createAssignment(parsed.data);
      navigate(`/assignments/${saved.id}`);
    } catch (err) {
      if (err instanceof ApiError && (err.body as { error?: string } | null)?.error === "code_taken") {
        setIssues(["code: Mã bài đã được dùng, hãy chọn mã khác"]);
      } else setIssues([errorMessage(err)]);
      setSaving(false);
    }
  }

  if (loading) return <p className="muted">Đang tải...</p>;

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <div className="flex items-center justify-between gap-3">
        <h2>{editing ? "Sửa bài tập" : "Tạo bài tập"}</h2>
        <div className="actions">
          <button type="button" className="btn" onClick={() => navigate(id ? `/assignments/${id}` : "/")}>Huỷ</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Đang lưu..." : "Lưu"}</button>
        </div>
      </div>

      {issues.length > 0 && (
        <div className="error">
          <b>Không lưu được:</b>
          <ul className="mt-1 pl-4.5 list-disc">{issues.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}

      <div className="card flex flex-col gap-3 p-5!">
        <h3>Thông tin chung</h3>
        <div className="row">
          <label className="field" style={{ flex: "0 0 160px" }}>
            <span className="field-label">Mã bài</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} maxLength={20} placeholder="BT01" />
          </label>
          <label className="field" style={{ flex: 3 }}>
            <span className="field-label">Tiêu đề</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
          </label>
          <label className="field" style={{ flex: "0 0 160px" }}>
            <span className="field-label">Ngôn ngữ</span>
            <select value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
              <option value="python">Python</option>
              <option value="cpp">C++</option>
            </select>
          </label>
        </div>
        <label className="field">
          <span className="field-label">Đề bài (Markdown)</span>
          <textarea className="min-h-70" value={statementMd} onChange={(e) => setStatementMd(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Code khung mẫu (tuỳ chọn)</span>
          <textarea className="font-mono text-[13px]" rows={8} value={templateCode} onChange={(e) => setTemplateCode(e.target.value)} spellCheck={false} />
        </label>
        <label className="field">
          <span className="field-label">Lời giải mẫu (tuỳ chọn)</span>
          <textarea className="font-mono text-[13px]" rows={8} value={referenceSolution} onChange={(e) => setReferenceSolution(e.target.value)} spellCheck={false} />
          <span className="muted small">Dùng để phát hiện AI lộ đáp án — SV không thấy.</span>
        </label>
        <div className="row">
          <label className="field">
            <span className="field-label">Time limit (ms)</span>
            <input type="number" min={100} max={30000} value={timeLimitMs} onChange={(e) => setTimeLimitMs(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Memory limit (MB)</span>
            <input type="number" min={16} max={512} value={memoryLimitMb} onChange={(e) => setMemoryLimitMb(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Hạn nộp (để trống = không hạn)</span>
            <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </label>
        </div>
      </div>

      <div className="card flex flex-col gap-3 p-5!">
        <div className="flex items-center justify-between gap-3">
          <h3>Test case</h3>
          <span className="muted">{tests.length} test: {sampleCount} mẫu, {tests.length - sampleCount} ẩn</span>
        </div>
        {tests.map((t, i) => (
          <div className="flex flex-col gap-2 rounded-lg border border-gray-300 bg-gray-50 p-3" key={t.key}>
            <b>Test {i + 1}</b>
            <div className="grid grid-cols-2 gap-3 [&_textarea]:min-h-24">
              <label className="field">
                <span className="field-label">Input</span>
                <textarea className="font-mono text-[13px]" value={t.input} onChange={(e) => patchTest(t.key, { input: e.target.value })} spellCheck={false} />
              </label>
              <label className="field">
                <span className="field-label">Output mong đợi</span>
                <textarea className="font-mono text-[13px]" value={t.expectedOutput} onChange={(e) => patchTest(t.key, { expectedOutput: e.target.value })} spellCheck={false} />
              </label>
            </div>
            <div className="flex items-center gap-4">
              <label className="checkbox">
                <input type="checkbox" checked={t.isSample} onChange={(e) => patchTest(t.key, { isSample: e.target.checked })} />
                Test mẫu (SV thấy)
              </label>
              <label className="field">
                <input value={t.note} maxLength={200} placeholder="Ghi chú, ví dụ: test biên" onChange={(e) => patchTest(t.key, { note: e.target.value })} />
              </label>
              <button type="button" className="btn text-red-600 hover:bg-red-50" disabled={tests.length <= 1} onClick={() => setTests((l) => l.filter((x) => x.key !== t.key))}>
                Xoá
              </button>
            </div>
          </div>
        ))}
        <div><button type="button" className="btn" onClick={() => setTests((l) => [...l, newTest()])}>Thêm test</button></div>
      </div>

      <div className="card flex flex-col gap-3 p-5!">
        <div className="flex items-center justify-between gap-3">
          <h3>Rubric</h3>
          <span className={`font-semibold${totalOk ? "" : " text-red-600"}`}>Tổng: {Math.round(total * 1000) / 1000} / {RUBRIC_TOTAL}</span>
        </div>
        {rubric.map((c) => (
          <div className="flex flex-col gap-2 rounded-lg border border-gray-300 bg-gray-50 p-3" key={c.key}>
            <div className="grid grid-cols-[140px_1fr_100px_auto] gap-3 items-end">
              <label className="field">
                <span className="field-label">Key</span>
                <input className="font-mono text-[13px]" value={c.critKey} placeholder="correctness" onChange={(e) => patchCrit(c.key, { critKey: e.target.value })} />
              </label>
              <label className="field">
                <span className="field-label">Tên</span>
                <input value={c.name} maxLength={100} onChange={(e) => patchCrit(c.key, { name: e.target.value })} />
              </label>
              <label className="field">
                <span className="field-label">Điểm tối đa</span>
                <input type="number" min={0.5} max={10} step={0.5} value={c.maxPoints} onChange={(e) => patchCrit(c.key, { maxPoints: e.target.value })} />
              </label>
              <button type="button" className="btn text-red-600 hover:bg-red-50" disabled={rubric.length <= 1} onClick={() => setRubric((l) => l.filter((x) => x.key !== c.key))}>
                Xoá
              </button>
            </div>
            <label className="field">
              <span className="field-label">Mô tả</span>
              <input value={c.description} maxLength={1000} onChange={(e) => patchCrit(c.key, { description: e.target.value })} />
            </label>
          </div>
        ))}
        <div><button type="button" className="btn" onClick={() => setRubric((l) => [...l, newCrit()])}>Thêm tiêu chí</button></div>
      </div>
    </form>
  );
}
