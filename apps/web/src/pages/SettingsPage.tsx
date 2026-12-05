import type { MaskedSecret, PublicSettings, SettingsSection, SettingsTestResult } from "@code-arena/shared";
import { useEffect, useState, type ReactNode } from "react";
import { errorMessage, getSettings, saveSettings, testSettings } from "../lib/api";

type Status = { ok: boolean; message: string } | null;

/** Trường bí mật: undefined = giữ nguyên, chuỗi = đặt mới, null = xoá. */
type SecretEdit = string | null | undefined;

export function SettingsPage() {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    getSettings()
      .then(setSettings)
      .catch((e) => setLoadError(errorMessage(e)));
  }, []);

  if (loadError) return <p className="error">{loadError}</p>;
  if (!settings) return <p className="muted">Đang tải…</p>;

  return (
    <>
      <h2>Cài đặt</h2>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(440px,1fr))] items-start gap-4">
        <LlmSection initial={settings.llm} onSaved={setSettings} />
        <SandboxSection initial={settings.sandbox} onSaved={setSettings} />
        <SimilaritySection initial={settings.similarity} onSaved={setSettings} />
        <PlagiarismSection initial={settings.plagiarism} onSaved={setSettings} />
        <AccountsSection initial={settings.accounts} onSaved={setSettings} />
      </div>
    </>
  );
}

// ---------- Khung chung ----------

function Section(props: {
  title: string;
  description?: string;
  section: SettingsSection;
  buildBody: () => Record<string, unknown>;
  onSaved: (s: PublicSettings) => void;
  testKind?: "llm" | "sandbox" | "similarity";
  onTested?: (r: SettingsTestResult) => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [status, setStatus] = useState<Status>(null);

  const save = async () => {
    setBusy("save");
    setStatus(null);
    try {
      props.onSaved(await saveSettings(props.section, props.buildBody()));
      setStatus({ ok: true, message: "Đã lưu." });
    } catch (e) {
      setStatus({ ok: false, message: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    if (!props.testKind) return;
    setBusy("test");
    setStatus(null);
    try {
      const r = await testSettings(props.testKind);
      props.onTested?.(r);
      setStatus(r);
    } catch (e) {
      setStatus({ ok: false, message: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card">
      <h3>{props.title}</h3>
      {props.description && <p className="muted small">{props.description}</p>}
      <div className="my-3 flex flex-col gap-3">{props.children}</div>
      <div className="actions">
        <button className="btn btn-primary" onClick={save} disabled={busy !== null}>
          {busy === "save" ? "Đang lưu…" : "Lưu"}
        </button>
        {props.testKind && (
          <button className="btn" onClick={test} disabled={busy !== null} title="Kiểm tra cấu hình đã lưu">
            {busy === "test" ? "Đang kiểm tra…" : "Test connection"}
          </button>
        )}
      </div>
      {status && <p className={status.ok ? "success" : "error"}>{status.message}</p>}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="muted small">{hint}</span>}
    </label>
  );
}

function SecretInput({ current, value, onChange }: { current: MaskedSecret; value: SecretEdit; onChange: (v: SecretEdit) => void }) {
  const state =
    value === null
      ? "Sẽ xoá khi lưu"
      : value
        ? "Sẽ thay khi lưu"
        : current.set
          ? current.source === "env"
            ? `Đang dùng key từ biến môi trường (${current.hint}) — nhập để lưu vào Settings`
            : `Đã đặt (${current.hint})`
          : "Chưa đặt";
  return (
    <div className="flex flex-col gap-1">
      <input
        type="password"
        autoComplete="off"
        placeholder={current.set ? "Nhập để thay key mới" : "Nhập API key"}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
      />
      <span className="muted small">{state}</span>
      {current.set && current.source === "db" && value !== null && (
        <button type="button" className="link small self-start" onClick={() => onChange(null)}>
          Xoá key
        </button>
      )}
    </div>
  );
}

const num = (s: string) => (s === "" ? NaN : Number(s));

// ---------- Các nhóm ----------

function LlmSection({ initial, onSaved }: { initial: PublicSettings["llm"]; onSaved: (s: PublicSettings) => void }) {
  const [v, setV] = useState(initial);
  const [key, setKey] = useState<SecretEdit>(undefined);
  const [models, setModels] = useState<string[]>([]);

  return (
    <Section
      title="AI chấm điểm (LLM)"
      description="Endpoint tương thích OpenAI. Lưu rồi bấm Test connection để nạp danh sách model."
      section="llm"
      buildBody={() => ({ ...v, apiKey: key })}
      onSaved={(s) => {
        setKey(undefined);
        setV(s.llm);
        onSaved(s);
      }}
      testKind="llm"
      onTested={(r) => r.models && setModels(r.models)}
    >
      <Field label="Base URL">
        <input value={v.baseUrl} onChange={(e) => setV({ ...v, baseUrl: e.target.value })} />
      </Field>
      <Field label="API key">
        <SecretInput current={initial.apiKey} value={key} onChange={setKey} />
      </Field>
      <datalist id="llm-models">
        {models.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <Field label="Model chấm điểm">
        <input list="llm-models" value={v.gradingModel} onChange={(e) => setV({ ...v, gradingModel: e.target.value })} />
      </Field>
      <Field label="Model cho thực nghiệm" hint="Để trống = dùng model chấm điểm">
        <input list="llm-models" value={v.experimentModel} onChange={(e) => setV({ ...v, experimentModel: e.target.value })} />
      </Field>
      <div className="row">
        <Field label="Temperature">
          <input type="number" step="0.1" min={0} max={2} value={v.temperature} onChange={(e) => setV({ ...v, temperature: num(e.target.value) })} />
        </Field>
        <Field label="Số lần chấm lại tối đa">
          <input type="number" min={0} max={5} value={v.maxSelfCheckRetries} onChange={(e) => setV({ ...v, maxSelfCheckRetries: num(e.target.value) })} />
        </Field>
        <Field label="Prompt mặc định">
          <select value={v.defaultPromptVersion} onChange={(e) => setV({ ...v, defaultPromptVersion: e.target.value as "v1" | "v2" | "v3" })}>
            <option value="v1">v1</option>
            <option value="v2">v2</option>
            <option value="v3">v3</option>
          </select>
        </Field>
      </div>
    </Section>
  );
}

function SandboxSection({ initial, onSaved }: { initial: PublicSettings["sandbox"]; onSaved: (s: PublicSettings) => void }) {
  const [v, setV] = useState(initial);
  const [key, setKey] = useState<SecretEdit>(undefined);

  return (
    <Section
      title="Sandbox chạy code"
      description="Test connection chạy thử Hello World bằng Python và C++."
      section="sandbox"
      buildBody={() => ({ ...v, apiKey: key })}
      onSaved={(s) => {
        setKey(undefined);
        setV(s.sandbox);
        onSaved(s);
      }}
      testKind="sandbox"
    >
      <Field label="Provider">
        <select value={v.provider} onChange={(e) => setV({ ...v, provider: e.target.value as "onlinecompiler" | "judge0" })}>
          <option value="onlinecompiler">onlinecompiler.io</option>
          <option value="judge0" disabled>
            Judge0 (sắp có)
          </option>
        </select>
      </Field>
      <Field label="Base URL">
        <input value={v.baseUrl} onChange={(e) => setV({ ...v, baseUrl: e.target.value })} />
      </Field>
      <Field label="API key">
        <SecretInput current={initial.apiKey} value={key} onChange={setKey} />
      </Field>
      <div className="row">
        <Field label="Time limit mặc định (ms)">
          <input type="number" min={100} max={30000} value={v.defaultTimeLimitMs} onChange={(e) => setV({ ...v, defaultTimeLimitMs: num(e.target.value) })} />
        </Field>
        <Field label="Memory limit mặc định (MB)">
          <input type="number" min={16} max={512} value={v.defaultMemoryLimitMb} onChange={(e) => setV({ ...v, defaultMemoryLimitMb: num(e.target.value) })} />
        </Field>
      </div>
    </Section>
  );
}

function SimilaritySection({ initial, onSaved }: { initial: PublicSettings["similarity"]; onSaved: (s: PublicSettings) => void }) {
  const [v, setV] = useState(initial);
  const [key, setKey] = useState<SecretEdit>(undefined);

  return (
    <Section
      title="Kết nối Nhóm 1.1 (kiểm tra sao chép)"
      section="similarity"
      buildBody={() => ({ ...v, apiKey: key })}
      onSaved={(s) => {
        setKey(undefined);
        setV(s.similarity);
        onSaved(s);
      }}
      testKind="similarity"
    >
      <label className="checkbox">
        <input type="checkbox" checked={v.useMock} onChange={(e) => setV({ ...v, useMock: e.target.checked })} />
        Dùng Mock 1.1 (dữ liệu giả lập, không gọi ra ngoài)
      </label>
      <Field label="Base URL" hint="Ví dụ: https://nhom-1-1.example.com">
        <input value={v.baseUrl} disabled={v.useMock} onChange={(e) => setV({ ...v, baseUrl: e.target.value })} />
      </Field>
      <Field label="X-API-Key">
        <SecretInput current={initial.apiKey} value={key} onChange={setKey} />
      </Field>
      <div className="row">
        <Field label="Chu kỳ poll (giây)">
          <input type="number" min={3} max={5} value={v.pollIntervalSec} onChange={(e) => setV({ ...v, pollIntervalSec: num(e.target.value) })} />
        </Field>
        <Field label="Timeout (phút)">
          <input type="number" min={1} max={60} value={v.timeoutMin} onChange={(e) => setV({ ...v, timeoutMin: num(e.target.value) })} />
        </Field>
      </div>
    </Section>
  );
}

function PlagiarismSection({ initial, onSaved }: { initial: PublicSettings["plagiarism"]; onSaved: (s: PublicSettings) => void }) {
  const [v, setV] = useState(initial);
  const levels = ["low", "medium", "high"] as const;
  const toggle = (l: (typeof levels)[number]) =>
    setV({ ...v, riskLevels: v.riskLevels.includes(l) ? v.riskLevels.filter((x) => x !== l) : [...v.riskLevels, l] });

  return (
    <Section
      title="Luật gắn cờ nghi chép"
      description="Bài bị gắn cờ khi thoả MỘT trong hai điều kiện: risk_level thuộc mức đã chọn, hoặc max_similarity vượt ngưỡng."
      section="plagiarism"
      buildBody={() => v}
      onSaved={(s) => {
        setV(s.plagiarism);
        onSaved(s);
      }}
    >
      <Field label="Gắn cờ khi risk_level là">
        <div className="flex gap-4">
          {levels.map((l) => (
            <label key={l} className="checkbox">
              <input type="checkbox" checked={v.riskLevels.includes(l)} onChange={() => toggle(l)} />
              {l}
            </label>
          ))}
        </div>
      </Field>
      <div className="row">
        <Field label="Hoặc max_similarity ≥ (%)" hint="Để trống = không dùng ngưỡng">
          <input
            type="number"
            min={0}
            max={100}
            value={v.minSimilarity ?? ""}
            onChange={(e) => setV({ ...v, minSimilarity: e.target.value === "" ? null : num(e.target.value) })}
          />
        </Field>
        <Field label="Số câu hỏi vấn đáp">
          <select value={v.vivaQuestionCount} onChange={(e) => setV({ ...v, vivaQuestionCount: Number(e.target.value) })}>
            <option value={2}>2</option>
            <option value={3}>3</option>
          </select>
        </Field>
      </div>
    </Section>
  );
}

function AccountsSection({ initial, onSaved }: { initial: PublicSettings["accounts"]; onSaved: (s: PublicSettings) => void }) {
  const [text, setText] = useState(initial.teacherEmails.join("\n"));

  return (
    <Section
      title="Tài khoản giảng viên"
      description="Email trong danh sách sẽ có quyền giảng viên ở lần đăng nhập kế tiếp."
      section="accounts"
      buildBody={() => ({
        teacherEmails: text
          .split(/[\n,]/)
          .map((s) => s.trim())
          .filter(Boolean),
      })}
      onSaved={(s) => {
        setText(s.accounts.teacherEmails.join("\n"));
        onSaved(s);
      }}
    >
      <Field label="Email giảng viên" hint="Mỗi dòng một email">
        <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
    </Section>
  );
}
