import type { DatasetCategory, GradingPlan, MatchedLines, PlanMetrics, VivaQuestion } from "@code-arena/shared";

/**
 * Chỉ số thực nghiệm (đề bài mục 4) — hàm thuần, không đụng DB, test ở scripts/experiment-metrics-check.ts.
 */

/** Một phần tử self_check_log như được lưu trong grading_runs. */
export type StoredLogEntry = { attempt?: number; errors?: string[]; codes?: string[]; error?: string };

/** Một lần chấm thực nghiệm, đã ghép với dữ liệu bộ dữ liệu (điểm chuẩn, trùng lặp). */
export type MetricRun = {
  plan: GradingPlan;
  submissionId: string;
  repeatIndex: number;
  category: DatasetCategory | null;
  /** null = lần chấm thất bại (không có output). */
  totalScore: number | null;
  /** criterionKey → điểm AI. */
  criteria: Record<string, number> | null;
  /** criterionKey → điểm chuẩn (null nếu chưa chấm tay đủ). */
  groundTruth: Record<string, number> | null;
  groundTruthTotal: number | null;
  attempts: number;
  selfCheckLog: StoredLogEntry[];
  latencyMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  /** Bài bị gắn cờ theo luật (Nhóm 1.1) và các đoạn nghi chép. */
  flagged: boolean;
  matchedLines: MatchedLines[];
  vivaQuestions: VivaQuestion[] | null;
};

/** Ngưỡng "lệch" dùng cho within05 và độ ổn định (đề bài: lệch quá 0.5 điểm). */
export const DEVIATION_THRESHOLD = 0.5;
const EPS = 1e-9;

export const round3 = (x: number) => Math.round(x * 1000) / 1000;
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Độ lệch chuẩn tổng thể (chia cho n). */
export function populationStdDev(xs: number[]): number {
  const m = mean(xs);
  if (m === null) return NaN;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
}

/** Các lần thử self-check (bỏ phần tử `{ error }` cuối mà persist thêm vào). */
export function attemptEntries(log: StoredLogEntry[]): StoredLogEntry[] {
  return log.filter((e) => Array.isArray(e.errors));
}

/** Lỗi self-check ở lần thử cuối. */
export function finalSelfCheckErrors(log: StoredLogEntry[]): string[] {
  const a = attemptEntries(log);
  return a.length ? (a[a.length - 1]!.errors ?? []) : [];
}

/** Thông điệp lỗi (không phải self-check) mà workflow lưu ở phần tử `{ error }`. */
export function runError(log: StoredLogEntry[]): string | null {
  for (let i = log.length - 1; i >= 0; i--) if (typeof log[i]!.error === "string") return log[i]!.error!;
  return null;
}

/** Nhận diện lỗi lộ lời giải khi log không có mã (dữ liệu cũ). */
const LEAK_RE = /khối code|dòng code liên tiếp|code viết liền|lời giải mẫu|đoạn code dài/;

/** Số lỗi mã "leak" qua mọi lần thử của một lần chấm. */
export function countLeaks(log: StoredLogEntry[]): number {
  let n = 0;
  for (const e of attemptEntries(log)) {
    const errors = e.errors ?? [];
    if (Array.isArray(e.codes) && e.codes.length === errors.length) n += e.codes.filter((c) => c === "leak").length;
    else n += errors.filter((m) => LEAK_RE.test(m)).length;
  }
  return n;
}

/** Lần thử cuối vẫn vi phạm self-check (kể cả output hỏng JSON/schema ở lần cuối). */
export function finalSelfCheckFailed(log: StoredLogEntry[]): boolean {
  return finalSelfCheckErrors(log).length > 0;
}

/** Câu hỏi vấn đáp "xoáy đúng": target_lines nằm trọn trong một khoảng matched_lines. */
export function isTargeted(q: VivaQuestion, ranges: MatchedLines[]): boolean {
  const { from_line: a, to_line: b } = q.target_lines;
  return a <= b && ranges.some((r) => r.from_line <= a && b <= r.to_line);
}


/**
 * Chỉ số của một phương án. `runs` chỉ gồm các lần chấm của phương án đó.
 *
 * - mae / bias / within05: trên mọi lần chấm có output và có điểm chuẩn; err = AI − chuẩn (tổng điểm).
 *   within05 = % lần chấm có |err| ≤ 0.5.
 * - maeByCriterion: |AI − chuẩn| theo từng criterionKey (chỉ khi output có tiêu chí đó).
 * - maeByCategory: MAE tổng điểm theo loại bài.
 * - Ổn định: với mỗi bài có ≥ 2 lần chấm thành công: trung vị tổng điểm; deviatingRuns = số lần |điểm − trung vị| > 0.5;
 *   unstableSubmissions = số bài có ≥ 1 lần lệch; meanStdDev = trung bình độ lệch chuẩn tổng thể từng bài.
 *   null nếu không bài nào có ≥ 2 lần chấm.
 * - selfCheckFailures: số lần chấm mà lần thử cuối còn lỗi self-check (gồm cả JSON/schema hỏng).
 * - leakDetections: tổng số lỗi mã "leak" qua mọi lần thử (kể cả đã sửa được khi chấm lại ở C).
 * - avgAttempts: trung bình số lần thử trên mọi lần chấm.
 * - vivaFlaggedCases: số lần chấm (có output) trên bài bị gắn cờ; vivaTargetingRate = % câu hỏi xoáy đúng
 *   trên tổng số câu hỏi của các ca đó (0 nếu có ca gắn cờ mà AI không hỏi câu nào; null nếu không có ca gắn cờ).
 * - avgLatencyMs: trung bình trên các lần chấm có latency; token: tổng.
 */
export function computePlanMetrics(plan: GradingPlan, runs: MetricRun[]): PlanMetrics {
  const ok = runs.filter((r) => r.totalScore !== null);

  // ---- Độ chính xác
  const withGt = ok.filter((r) => r.groundTruthTotal !== null);
  const errs = withGt.map((r) => r.totalScore! - r.groundTruthTotal!);
  const mae = mean(errs.map(Math.abs));
  const bias = mean(errs);
  const within05 = errs.length ? (100 * errs.filter((e) => Math.abs(e) <= DEVIATION_THRESHOLD + EPS).length) / errs.length : null;

  const byCrit = new Map<string, number[]>();
  for (const r of withGt) {
    if (!r.groundTruth || !r.criteria) continue;
    for (const [key, gt] of Object.entries(r.groundTruth)) {
      const ai = r.criteria[key];
      if (ai === undefined) continue;
      const list = byCrit.get(key) ?? [];
      list.push(Math.abs(ai - gt));
      byCrit.set(key, list);
    }
  }
  const maeByCriterion: Record<string, number> = {};
  for (const [k, v] of byCrit) maeByCriterion[k] = round3(mean(v)!);

  const byCat = new Map<DatasetCategory, number[]>();
  for (const r of withGt) {
    if (!r.category) continue;
    const list = byCat.get(r.category) ?? [];
    list.push(Math.abs(r.totalScore! - r.groundTruthTotal!));
    byCat.set(r.category, list);
  }
  const maeByCategory: Partial<Record<DatasetCategory, number>> = {};
  for (const [k, v] of byCat) maeByCategory[k] = round3(mean(v)!);

  // ---- Độ ổn định
  const bySub = new Map<string, number[]>();
  for (const r of ok) {
    const list = bySub.get(r.submissionId) ?? [];
    list.push(r.totalScore!);
    bySub.set(r.submissionId, list);
  }
  let consistencySubmissions = 0;
  let deviating = 0;
  let unstable = 0;
  const stds: number[] = [];
  for (const totals of bySub.values()) {
    if (totals.length < 2) continue;
    consistencySubmissions++;
    const med = median(totals);
    const d = totals.filter((t) => Math.abs(t - med) > DEVIATION_THRESHOLD + EPS).length;
    deviating += d;
    if (d > 0) unstable++;
    stds.push(populationStdDev(totals));
  }
  const hasConsistency = consistencySubmissions > 0;

  // ---- Vấn đáp trên ca gắn cờ
  const flaggedRuns = ok.filter((r) => r.flagged);
  let vivaQuestions = 0;
  let vivaTargeted = 0;
  for (const r of flaggedRuns) {
    for (const q of r.vivaQuestions ?? []) {
      vivaQuestions++;
      if (isTargeted(q, r.matchedLines)) vivaTargeted++;
    }
  }

  const latencies = runs.map((r) => r.latencyMs).filter((x): x is number => typeof x === "number" && x > 0);
  const avgLatency = mean(latencies);
  const avgAttempts = mean(runs.map((r) => r.attempts));

  return {
    plan,
    runs: runs.length,
    failedRuns: runs.length - ok.length,
    mae: mae === null ? null : round3(mae),
    bias: bias === null ? null : round3(bias),
    within05: within05 === null ? null : round3(within05),
    maeByCriterion,
    maeByCategory,
    unstableSubmissions: hasConsistency ? unstable : null,
    deviatingRuns: hasConsistency ? deviating : null,
    meanStdDev: hasConsistency ? round3(mean(stds)!) : null,
    selfCheckFailures: runs.filter((r) => finalSelfCheckFailed(r.selfCheckLog)).length,
    leakDetections: runs.reduce((s, r) => s + countLeaks(r.selfCheckLog), 0),
    avgAttempts: avgAttempts === null ? 0 : round3(avgAttempts),
    vivaTargetingRate: flaggedRuns.length ? (vivaQuestions ? round3((100 * vivaTargeted) / vivaQuestions) : 0) : null,
    vivaFlaggedCases: flaggedRuns.length,
    avgLatencyMs: avgLatency === null ? null : Math.round(avgLatency),
    totalPromptTokens: runs.reduce((s, r) => s + (r.promptTokens ?? 0), 0),
    totalCompletionTokens: runs.reduce((s, r) => s + (r.completionTokens ?? 0), 0),
    accuracySamples: errs.length,
    consistencySubmissions,
    vivaQuestions,
    vivaTargetedQuestions: vivaTargeted,
  };
}

/** Chỉ số cho từng phương án theo thứ tự `plans`. */
export function computeMetrics(plans: GradingPlan[], runs: MetricRun[]): PlanMetrics[] {
  return plans.map((p) => computePlanMetrics(p, runs.filter((r) => r.plan === p)));
}

// ---------- Tạm dừng khi bị giới hạn lượt gọi ----------

/** 00:00 UTC ngày kế tiếp + 1 phút. */
export function nextUtcMidnightPlus1m(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 1, 0);
}

/**
 * Thời điểm chạy tiếp sau khi gặp 429.
 * - Có retryAfterMs (Retry-After / X-RateLimit-Reset): now + retryAfterMs + 2 s.
 * - Không có nhưng là giới hạn theo ngày: 00:00 UTC kế tiếp + 1 phút.
 * - Không có gì: 1 giờ.
 * Luôn chờ ít nhất 5 s × 2^(consecutive−1) (tránh vòng lặp nhanh khi reset nằm trong quá khứ), tối đa 1 giờ cho mức sàn này.
 * Trần 36 giờ.
 */
export function computeResumeAt(
  now: number,
  info: { retryAfterMs?: number; dailyLimit?: boolean },
  consecutive = 1,
): number {
  let at: number;
  if (info.retryAfterMs !== undefined && Number.isFinite(info.retryAfterMs)) at = now + info.retryAfterMs + 2_000;
  else if (info.dailyLimit) at = nextUtcMidnightPlus1m(now);
  else at = now + 3_600_000;
  const floor = Math.min(3_600_000, 5_000 * 2 ** Math.max(0, consecutive - 1));
  return Math.min(Math.max(at, now + floor), now + 36 * 3_600_000);
}

/** Khoảng nghỉ giữa hai lần chấm (free tier ~20 request/phút): ≥ 4 s, ≈ 3.5 s mỗi HTTP call. */
export function paceMs(llmCalls: number | undefined): number {
  return Math.max(4_000, Math.round((llmCalls ?? 1) * 3_500));
}

// ---------- CSV ----------

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = typeof v === "number" ? String(round3(v)) : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
