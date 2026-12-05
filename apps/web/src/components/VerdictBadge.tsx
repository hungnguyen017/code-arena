import type { SubmissionStatus, Verdict } from "@code-arena/shared";

const LABEL: Record<Verdict, string> = {
  AC: "Đạt (AC)",
  WA: "Sai kết quả (WA)",
  TLE: "Quá thời gian (TLE)",
  MLE: "Quá bộ nhớ (MLE)",
  RE: "Lỗi khi chạy (RE)",
  CE: "Lỗi biên dịch (CE)",
};

/** Verdict tổng / từng test. `short` chỉ hiện mã (AC, WA…). */
export function VerdictBadge({ verdict, short = false }: { verdict: Verdict; short?: boolean }) {
  return (
    <span className={`verdict verdict-${verdict}`} title={LABEL[verdict]}>
      {short ? verdict : LABEL[verdict]}
    </span>
  );
}

/** Trạng thái bài nộp: chờ / đang chạy / lỗi hệ thống, hoặc verdict khi đã chấm. */
export function SubmissionStatusBadge({ status, verdict }: { status: SubmissionStatus; verdict: Verdict | null }) {
  if (status === "judged" && verdict) return <VerdictBadge verdict={verdict} />;
  const text = { queued: "Đang chờ", running: "Đang chạy test", judged: "Đã chấm", error: "Lỗi hệ thống" }[status];
  return <span className={`verdict status-${status}`}>{text}</span>;
}
