import type { DatasetCategory, GradingPlan, MatchedLines, PlanMetrics, VivaQuestion } from "@code-arena/shared";

/**
 * Experiment metrics (spec section 4) — pure functions, no DB access, tested in scripts/experiment-metrics-check.ts.
 */

/** One self_check_log element as stored in grading_runs. */
export type StoredLogEntry = { attempt?: number; errors?: string[]; codes?: string[]; error?: string };

/** One experiment grading, joined with dataset data (reference score, duplicates). */
export type MetricRun = {
  plan: GradingPlan;
  submissionId: string;
  repeatIndex: number;
  category: DatasetCategory | null;
  /** null = the grading failed (no output). */
  totalScore: number | null;
  /** criterionKey -> AI score. */
  criteria: Record<string, number> | null;
  /** criterionKey -> reference score (null if not fully hand-graded). */
  groundTruth: Record<string, number> | null;
  groundTruthTotal: number | null;
  attempts: number;
  selfCheckLog: StoredLogEntry[];
  latencyMs: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
  /** Submission flagged by the rules (Group 1.1) and the suspected copied ranges. */
  flagged: boolean;
  matchedLines: MatchedLines[];
  vivaQuestions: VivaQuestion[] | null;
};

/** "Deviation" threshold used for within05 and stability (spec: deviating by more than 0.5 points). */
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

/** Population standard deviation (divide by n). */
export function populationStdDev(xs: number[]): number {
  const m = mean(xs);
  if (m === null) return NaN;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
}

/** Self-check attempts (dropping the trailing `{ error }` element that persist appends). */
export function attemptEntries(log: StoredLogEntry[]): StoredLogEntry[] {
  return log.filter((e) => Array.isArray(e.errors));
}

/** Self-check error of the last attempt. */
export function finalSelfCheckErrors(log: StoredLogEntry[]): string[] {
  const a = attemptEntries(log);
  return a.length ? (a[a.length - 1]!.errors ?? []) : [];
}

/** Error message (not self-check) that the workflow stores in the `{ error }` element. */
export function runError(log: StoredLogEntry[]): string | null {
  for (let i = log.length - 1; i >= 0; i--) if (typeof log[i]!.error === "string") return log[i]!.error!;
  return null;
}

/** Detect solution-leak errors when the log has no code (old data). */
const LEAK_RE = /khối code|dòng code liên tiếp|code viết liền|lời giải mẫu|đoạn code dài/;

/** Number of "leak" error codes across all attempts of one grading. */
export function countLeaks(log: StoredLogEntry[]): number {
  let n = 0;
  for (const e of attemptEntries(log)) {
    const errors = e.errors ?? [];
    if (Array.isArray(e.codes) && e.codes.length === errors.length) n += e.codes.filter((c) => c === "leak").length;
    else n += errors.filter((m) => LEAK_RE.test(m)).length;
  }
  return n;
}

/** The last attempt still violates self-check (including broken JSON/schema output on the last attempt). */
export function finalSelfCheckFailed(log: StoredLogEntry[]): boolean {
  return finalSelfCheckErrors(log).length > 0;
}

/** A viva question that "hits the mark": target_lines lie entirely within one matched_lines range. */
export function isTargeted(q: VivaQuestion, ranges: MatchedLines[]): boolean {
  const { from_line: a, to_line: b } = q.target_lines;
  return a <= b && ranges.some((r) => r.from_line <= a && b <= r.to_line);
}


/**
 * Metrics for one plan. `runs` contains only that plan's gradings.
 *
 * - mae / bias / within05: over all gradings with output and a reference score; err = AI − reference (total score).
 *   within05 = % of gradings with |err| <= 0.5.
 * - maeByCriterion: |AI − reference| per criterionKey (only when the output has that criterion).
 * - maeByCategory: MAE of the total score per assignment category.
 * - Stability: for each submission with >= 2 successful gradings: median total score; deviatingRuns = number of runs with |score − median| > 0.5;
 *   unstableSubmissions = submissions with >= 1 deviating run; meanStdDev = mean of each submission's population std dev.
 *   null if no submission has >= 2 gradings.
 * - selfCheckFailures: gradings whose last attempt still has a self-check error (including broken JSON/schema).
 * - leakDetections: total "leak" error codes across all attempts (including ones fixed on re-grade in C).
 * - avgAttempts: mean number of attempts over all gradings.
 * - vivaFlaggedCases: gradings (with output) on flagged submissions; vivaTargetingRate = % of on-target questions
 *   over all questions of those cases (0 if a flagged case got no AI question; null if no flagged cases).
 * - avgLatencyMs: mean over gradings that have latency; tokens: total.
 */
export function computePlanMetrics(plan: GradingPlan, runs: MetricRun[]): PlanMetrics {
  const ok = runs.filter((r) => r.totalScore !== null);

  // ---- Accuracy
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

  // ---- Stability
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

  // ---- Viva on flagged cases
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

/** Metrics per plan, in the order of `plans`. */
export function computeMetrics(plans: GradingPlan[], runs: MetricRun[]): PlanMetrics[] {
  return plans.map((p) => computePlanMetrics(p, runs.filter((r) => r.plan === p)));
}

// ---------- Pause on rate limit ----------

/** 00:00 UTC of the next day + 1 minute. */
export function nextUtcMidnightPlus1m(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 1, 0);
}

/**
 * Time to resume after a 429.
 * - With retryAfterMs (Retry-After / X-RateLimit-Reset): now + retryAfterMs + 2 s.
 * - Without it but a daily limit: next 00:00 UTC + 1 minute.
 * - Otherwise: 1 hour.
 * Always waits at least 5 s × 2^(consecutive−1) (avoids a tight loop when the reset is in the past), capped at 1 hour for this floor.
 * Hard cap of 36 hours.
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

/** Gap between two gradings (free tier ~20 requests/minute): >= 4 s, ~3.5 s per HTTP call. */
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
