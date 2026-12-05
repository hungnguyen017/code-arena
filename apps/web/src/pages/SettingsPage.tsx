import type { MaskedSecret, PublicSettings, SettingsSection, SettingsTestResult } from "@code-arena/shared";
import { CheckCircle2, KeyRound, Loader2, PlugZap, Save, Trash2, XCircle } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, getSettings, saveSettings, testSettings } from "../lib/api";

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Cài đặt</h1>
        <p className="text-sm text-muted-foreground">Kết nối AI, sandbox, Nhóm 1.1 và các luật chấm bài.</p>
      </div>
      {loadError && (
        <Alert variant="destructive">
          <XCircle />
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      )}
      {!settings && !loadError && (
        <div className="grid gap-6 lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-80 rounded-xl" />
          ))}
        </div>
      )}
      {settings && (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <LlmSection initial={settings.llm} onSaved={setSettings} />
          <SandboxSection initial={settings.sandbox} onSaved={setSettings} />
          <SimilaritySection initial={settings.similarity} onSaved={setSettings} />
          <PlagiarismSection initial={settings.plagiarism} onSaved={setSettings} />
          <AccountsSection initial={settings.accounts} onSaved={setSettings} />
        </div>
      )}
    </div>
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
  const [testResult, setTestResult] = useState<SettingsTestResult | null>(null);

  const save = async () => {
    setBusy("save");
    try {
      props.onSaved(await saveSettings(props.section, props.buildBody()));
      toast.success(`Đã lưu "${props.title}"`);
    } catch (e) {
      toast.error("Lưu thất bại", { description: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    if (!props.testKind) return;
    setBusy("test");
    setTestResult(null);
    try {
      const r = await testSettings(props.testKind);
      props.onTested?.(r);
      setTestResult(r);
    } catch (e) {
      setTestResult({ ok: false, message: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{props.title}</CardTitle>
        {props.description && <CardDescription>{props.description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-4">
        {props.children}
        {testResult && (
          <Alert variant={testResult.ok ? "default" : "destructive"}>
            {testResult.ok ? <CheckCircle2 className="text-emerald-600" /> : <XCircle />}
            <AlertDescription>{testResult.message}</AlertDescription>
          </Alert>
        )}
      </CardContent>
      <CardFooter className="gap-2">
        <Button onClick={save} disabled={busy !== null}>
          {busy === "save" ? <Loader2 className="animate-spin" /> : <Save />}
          Lưu
        </Button>
        {props.testKind && (
          <Button variant="outline" onClick={test} disabled={busy !== null} title="Kiểm tra cấu hình đã lưu">
            {busy === "test" ? <Loader2 className="animate-spin" /> : <PlugZap />}
            Test connection
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

function Field({ label, hint, children, id }: { label: string; hint?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <div className="grid flex-1 content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function SecretInput({
  label,
  current,
  value,
  onChange,
}: {
  label: string;
  current: MaskedSecret;
  value: SecretEdit;
  onChange: (v: SecretEdit) => void;
}) {
  const id = useId();
  const status =
    value === null ? (
      <Badge variant="destructive">Sẽ xoá khi lưu</Badge>
    ) : value ? (
      <Badge variant="secondary">Sẽ thay khi lưu</Badge>
    ) : current.set ? (
      current.source === "env" ? (
        <Badge variant="outline">Từ biến môi trường {current.hint}</Badge>
      ) : (
        <Badge variant="outline">
          <KeyRound />
          Đã đặt {current.hint}
        </Badge>
      )
    ) : (
      <Badge variant="outline" className="text-muted-foreground">
        Chưa đặt
      </Badge>
    );

  return (
    <Field label={label} id={id}>
      <div className="flex gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="off"
          placeholder={current.set ? "Nhập để thay key mới" : "Nhập API key"}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
        />
        {current.set && current.source === "db" && value !== null && (
          <Button type="button" variant="outline" size="icon" title="Xoá key" onClick={() => onChange(null)}>
            <Trash2 />
          </Button>
        )}
      </div>
      <div>{status}</div>
    </Field>
  );
}

function NumberInput({
  value,
  onChange,
  ...rest
}: { value: number; onChange: (n: number) => void } & Omit<React.ComponentProps<typeof Input>, "value" | "onChange">) {
  return (
    <Input
      type="number"
      value={Number.isNaN(value) ? "" : value}
      onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))}
      {...rest}
    />
  );
}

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
        <Input value={v.baseUrl} onChange={(e) => setV({ ...v, baseUrl: e.target.value })} />
      </Field>
      <SecretInput label="API key" current={initial.apiKey} value={key} onChange={setKey} />
      <datalist id="llm-models">
        {models.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      <div className="flex flex-col gap-4 sm:flex-row">
        <Field label="Model chấm điểm" hint={models.length ? `${models.length} model khả dụng` : undefined}>
          <Input list="llm-models" value={v.gradingModel} onChange={(e) => setV({ ...v, gradingModel: e.target.value })} />
        </Field>
        <Field label="Model cho thực nghiệm" hint="Để trống = dùng model chấm điểm">
          <Input list="llm-models" value={v.experimentModel} onChange={(e) => setV({ ...v, experimentModel: e.target.value })} />
        </Field>
      </div>
      <div className="flex flex-col gap-4 sm:flex-row">
        <Field label="Temperature">
          <NumberInput step="0.1" min={0} max={2} value={v.temperature} onChange={(n) => setV({ ...v, temperature: n })} />
        </Field>
        <Field label="Số lần chấm lại tối đa">
          <NumberInput min={0} max={5} value={v.maxSelfCheckRetries} onChange={(n) => setV({ ...v, maxSelfCheckRetries: n })} />
        </Field>
        <Field label="Prompt mặc định">
          <Select value={v.defaultPromptVersion} onValueChange={(x) => setV({ ...v, defaultPromptVersion: x as "v1" | "v2" | "v3" })}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="v1">v1</SelectItem>
              <SelectItem value="v2">v2</SelectItem>
              <SelectItem value="v3">v3</SelectItem>
            </SelectContent>
          </Select>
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
        <Select value={v.provider} onValueChange={(x) => setV({ ...v, provider: x as "onlinecompiler" | "judge0" })}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="onlinecompiler">onlinecompiler.io</SelectItem>
            <SelectItem value="judge0" disabled>
              Judge0 (sắp có)
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label="Base URL">
        <Input value={v.baseUrl} onChange={(e) => setV({ ...v, baseUrl: e.target.value })} />
      </Field>
      <SecretInput label="API key" current={initial.apiKey} value={key} onChange={setKey} />
      <div className="flex flex-col gap-4 sm:flex-row">
        <Field label="Time limit mặc định (ms)">
          <NumberInput min={100} max={30000} value={v.defaultTimeLimitMs} onChange={(n) => setV({ ...v, defaultTimeLimitMs: n })} />
        </Field>
        <Field label="Memory limit mặc định (MB)">
          <NumberInput min={16} max={512} value={v.defaultMemoryLimitMb} onChange={(n) => setV({ ...v, defaultMemoryLimitMb: n })} />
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
      <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
        <div>
          <Label htmlFor="use-mock">Dùng Mock 1.1</Label>
          <p className="text-xs text-muted-foreground">Dữ liệu giả lập, không gọi ra ngoài.</p>
        </div>
        <Switch id="use-mock" checked={v.useMock} onCheckedChange={(c) => setV({ ...v, useMock: c })} />
      </div>
      <Field label="Base URL" hint="Ví dụ: https://nhom-1-1.example.com">
        <Input value={v.baseUrl} disabled={v.useMock} onChange={(e) => setV({ ...v, baseUrl: e.target.value })} />
      </Field>
      <SecretInput label="X-API-Key" current={initial.apiKey} value={key} onChange={setKey} />
      <div className="flex flex-col gap-4 sm:flex-row">
        <Field label="Chu kỳ poll (giây)">
          <NumberInput min={3} max={5} value={v.pollIntervalSec} onChange={(n) => setV({ ...v, pollIntervalSec: n })} />
        </Field>
        <Field label="Timeout (phút)">
          <NumberInput min={1} max={60} value={v.timeoutMin} onChange={(n) => setV({ ...v, timeoutMin: n })} />
        </Field>
      </div>
    </Section>
  );
}

function PlagiarismSection({ initial, onSaved }: { initial: PublicSettings["plagiarism"]; onSaved: (s: PublicSettings) => void }) {
  const [v, setV] = useState(initial);
  const levels = ["low", "medium", "high"] as const;
  const toggle = (l: (typeof levels)[number], on: boolean) =>
    setV({ ...v, riskLevels: on ? [...new Set([...v.riskLevels, l])] : v.riskLevels.filter((x) => x !== l) });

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
      <div className="grid gap-2">
        <Label>Gắn cờ khi risk_level là</Label>
        <div className="flex gap-6">
          {levels.map((l) => (
            <div key={l} className="flex items-center gap-2">
              <Checkbox id={`risk-${l}`} checked={v.riskLevels.includes(l)} onCheckedChange={(c) => toggle(l, c === true)} />
              <Label htmlFor={`risk-${l}`} className="font-normal">
                {l}
              </Label>
            </div>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-4 sm:flex-row">
        <Field label="Hoặc max_similarity ≥ (%)" hint="Để trống = không dùng ngưỡng">
          <Input
            type="number"
            min={0}
            max={100}
            value={v.minSimilarity ?? ""}
            onChange={(e) => setV({ ...v, minSimilarity: e.target.value === "" ? null : Number(e.target.value) })}
          />
        </Field>
        <Field label="Số câu hỏi vấn đáp">
          <Select value={String(v.vivaQuestionCount)} onValueChange={(x) => setV({ ...v, vivaQuestionCount: Number(x) })}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="2">2 câu</SelectItem>
              <SelectItem value="3">3 câu</SelectItem>
            </SelectContent>
          </Select>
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
        <Textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="gv@truong.edu.vn" />
      </Field>
    </Section>
  );
}
