import type { TestRunView } from "@code-arena/shared";
import { useState } from "react";
import { VerdictBadge } from "./VerdictBadge";

const mono = "max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-gray-50 p-2 font-mono text-xs";

export function CompileErrorBox({ text }: { text: string }) {
  return (
    <div className="my-3">
      <div className="mb-1 text-sm font-medium text-red-700">Lỗi biên dịch</div>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-red-200 bg-red-50 p-3 font-mono text-xs text-red-900">{text}</pre>
    </div>
  );
}

function Block({ label, text }: { label: string; text?: string }) {
  if (text === undefined) return null;
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-gray-500">{label}</div>
      <pre className={mono}>{text === "" ? "(trống)" : text}</pre>
    </div>
  );
}

/** Bảng kết quả từng test, bấm dòng để xem input/expected/stdout/stderr. */
export function CodeTestTable({ tests }: { tests: TestRunView[] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
          <th className="py-2 pr-2">#</th>
          <th className="pr-2">Loại</th>
          <th className="pr-2">Kết quả</th>
          <th className="pr-2">Thời gian</th>
          <th className="pr-2">Bộ nhớ</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {tests.map((t) => {
          const detail = t.input !== undefined || t.expectedOutput !== undefined || t.stdout !== undefined || t.stderr !== undefined;
          const isOpen = open.has(t.testCaseId);
          return (
            <FragmentRow key={t.testCaseId}>
              <tr className="border-b border-gray-100">
                <td className="py-2 pr-2">{t.ord + 1}</td>
                <td className="pr-2">{t.isSample ? "Test mẫu" : "Test ẩn"}</td>
                <td className="pr-2"><VerdictBadge verdict={t.verdict} short /></td>
                <td className="pr-2">{t.timeMs != null ? `${t.timeMs} ms` : "—"}</td>
                <td className="pr-2">{t.memoryKb != null ? `${(t.memoryKb / 1024).toFixed(1)} MB` : "—"}</td>
                <td className="text-right">
                  {detail && (
                    <button type="button" className="text-xs text-blue-600 hover:underline" onClick={() => toggle(t.testCaseId)}>
                      {isOpen ? "Ẩn chi tiết" : "Chi tiết"}
                    </button>
                  )}
                </td>
              </tr>
              {isOpen && (
                <tr className="border-b border-gray-100">
                  <td colSpan={6} className="pb-3">
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Block label="Input" text={t.input} />
                      <Block label="Kết quả mong đợi" text={t.expectedOutput} />
                      <Block label="Stdout" text={t.stdout} />
                      <Block label="Stderr" text={t.stderr} />
                    </div>
                  </td>
                </tr>
              )}
            </FragmentRow>
          );
        })}
      </tbody>
    </table>
  );
}

import { Fragment, type ReactNode } from "react";
function FragmentRow({ children }: { children: ReactNode }) {
  return <Fragment>{children}</Fragment>;
}
