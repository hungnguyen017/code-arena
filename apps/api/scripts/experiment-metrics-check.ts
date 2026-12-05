/**
 * Checks the pure functions of the experiment code (src/experiments/metrics.ts + parseRateLimit).
 * Run:
 *   npx esbuild apps/api/scripts/experiment-metrics-check.ts --bundle --platform=node --format=esm \
 *     --loader:.md=text --outfile=/tmp/emc.mjs && node /tmp/emc.mjs
 */
import { parseRateLimit } from "../src/ai/llm";
import {
  computeMetrics,
  computePlanMetrics,
  computeResumeAt,
  countLeaks,
  finalSelfCheckErrors,
  median,
  nextUtcMidnightPlus1m,
  paceMs,
  populationStdDev,
  runError,
  toCsv,
  type MetricRun,
} from "../src/experiments/metrics";

let pass = 0;
let fail = 0;
function ok(name: string, cond: boolean, detail?: unknown) {
  if (cond) pass++;
  else fail++;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${cond || detail === undefined ? "" : ` → ${JSON.stringify(detail)}`}`);
}
const near = (a: number | null, b: number, eps = 1e-3) => a !== null && Math.abs(a - b) < eps;

let seq = 0;
function run(p: Partial<MetricRun>): MetricRun {
  return {
    plan: "A",
    submissionId: `s${seq++}`,
    repeatIndex: 0,
    category: null,
    totalScore: 5,
    criteria: null,
    groundTruth: null,
    groundTruthTotal: null,
    attempts: 1,
    selfCheckLog: [{ attempt: 1, errors: [], codes: [] }],
    latencyMs: 1000,
    promptTokens: 100,
    completionTokens: 50,
    flagged: false,
    matchedLines: [],
    vivaQuestions: [],
    ...p,
  };
}

// ---- helpers
ok("median odd", median([3, 1, 2]) === 2);
ok("median even", median([1, 2, 3, 10]) === 2.5);
ok("population std", near(populationStdDev([2, 4, 4, 4, 5, 5, 7, 9]), 2));

// ---- accuracy
{
  const runs = [
    run({ totalScore: 8, groundTruthTotal: 7, category: "correct", criteria: { a: 5, b: 3 }, groundTruth: { a: 4, b: 3 } }),
    run({ totalScore: 6, groundTruthTotal: 7, category: "correct", criteria: { a: 3, b: 3 }, groundTruth: { a: 4, b: 3 } }),
    run({ totalScore: 4.4, groundTruthTotal: 4, category: "wrong", criteria: { a: 2.4 }, groundTruth: { a: 2, b: 2 } }),
    run({ totalScore: null, groundTruthTotal: 4, attempts: 1, selfCheckLog: [{ attempt: 1, errors: ["x"], codes: ["schema"] }, { error: "Output AI không hợp lệ" }] }),
    run({ totalScore: 9, groundTruthTotal: null }),
  ];
  const m = computePlanMetrics("A", runs);
  ok("runs / failedRuns", m.runs === 5 && m.failedRuns === 1, m);
  ok("accuracySamples excludes failed + no-GT", m.accuracySamples === 3, m.accuracySamples);
  ok("mae = (1+1+0.4)/3", near(m.mae, 0.8), m.mae);
  ok("bias = (1-1+0.4)/3", near(m.bias, 0.133), m.bias);
  ok("within05 = 1/3 → 33.333%", near(m.within05, 33.333), m.within05);
  ok("maeByCriterion a = (1+1+0.4)/3, b = 0 (missing key skipped)", near(m.maeByCriterion.a!, 0.8) && m.maeByCriterion.b === 0, m.maeByCriterion);
  ok("maeByCategory", m.maeByCategory.correct === 1 && near(m.maeByCategory.wrong!, 0.4), m.maeByCategory);
  ok("selfCheckFailures counts final schema failure", m.selfCheckFailures === 1, m.selfCheckFailures);
  ok("no consistency with single runs", m.unstableSubmissions === null && m.deviatingRuns === null && m.meanStdDev === null);
  ok("tokens summed", m.totalPromptTokens === 500 && m.totalCompletionTokens === 250);
  ok("avg latency", m.avgLatencyMs === 1000);
  ok("no flagged → viva null", m.vivaTargetingRate === null && m.vivaFlaggedCases === 0);
}
{
  const m = computePlanMetrics("B", [run({ plan: "B", groundTruthTotal: null })]);
  ok("no GT → accuracy null", m.mae === null && m.bias === null && m.within05 === null);
  ok("within05 boundary |0.5| counts", near(computePlanMetrics("A", [run({ totalScore: 7.5, groundTruthTotal: 7 })]).within05, 100));
}

// ---- consistency
{
  const s1 = [7, 7, 7.5, 7, 8.5].map((t, i) => run({ submissionId: "X", repeatIndex: i, totalScore: t }));
  const s2 = [5, 5, 5, 5, 5].map((t, i) => run({ submissionId: "Y", repeatIndex: i, totalScore: t }));
  const s3 = [run({ submissionId: "Z", totalScore: 3 }), run({ submissionId: "Z", repeatIndex: 1, totalScore: null })];
  const m = computePlanMetrics("C", [...s1, ...s2, ...s3]);
  ok("consistencySubmissions (Z has 1 ok run)", m.consistencySubmissions === 2, m.consistencySubmissions);
  // X: median 7 → |7.5-7|=0.5 not > 0.5; 8.5 deviates → 1 run
  ok("deviatingRuns = 1 (0.5 is not > 0.5)", m.deviatingRuns === 1, m.deviatingRuns);
  ok("unstableSubmissions = 1", m.unstableSubmissions === 1, m.unstableSubmissions);
  const stdX = populationStdDev([7, 7, 7.5, 7, 8.5]);
  ok("meanStdDev = (stdX + 0)/2", near(m.meanStdDev, stdX / 2), [m.meanStdDev, stdX / 2]);
}

// ---- self-check / leak
{
  const log = [
    { attempt: 1, errors: ["a", "b", "c"], codes: ["leak", "sum", "leak"] },
    { attempt: 2, errors: [], codes: [] },
  ];
  ok("countLeaks across attempts (fixed at C)", countLeaks(log) === 2);
  ok("countLeaks fallback regex without codes", countLeaks([{ attempt: 1, errors: ["feedback_for_student.suggestions[0] chứa khối code (```)", "total_score sai"] }]) === 1);
  ok("finalSelfCheckErrors = last attempt", finalSelfCheckErrors(log).length === 0);
  ok("runError picks {error}", runError([{ attempt: 1, errors: [] }, { error: "boom" }]) === "boom");
  const m = computePlanMetrics("C", [run({ selfCheckLog: log, attempts: 2 }), run({ attempts: 1 })]);
  ok("leakDetections + avgAttempts", m.leakDetections === 2 && m.avgAttempts === 1.5 && m.selfCheckFailures === 0, m);
  const sf = computePlanMetrics("A", [run({ selfCheckLog: [{ attempt: 1, errors: ["sum"], codes: ["sum"] }, { error: "Self-check vi phạm" }] })]);
  ok("selfCheckFailures with output kept", sf.selfCheckFailures === 1 && sf.failedRuns === 0);
}

// ---- viva targeting
{
  const ranges = [{ from_line: 10, to_line: 20 }];
  const q = (a: number, b: number) => ({ question: "?", target_lines: { from_line: a, to_line: b }, expected_answer: "!" });
  const m = computePlanMetrics("C", [
    run({ flagged: true, matchedLines: ranges, vivaQuestions: [q(10, 12), q(15, 20), q(19, 22)] }),
    run({ flagged: true, matchedLines: ranges, vivaQuestions: [q(1, 3)] }),
    run({ flagged: false, matchedLines: ranges, vivaQuestions: [q(1, 3)] }),
    run({ flagged: true, totalScore: null, vivaQuestions: null }),
  ]);
  ok("vivaFlaggedCases counts flagged runs with output", m.vivaFlaggedCases === 2, m.vivaFlaggedCases);
  ok("viva counts", m.vivaQuestions === 4 && m.vivaTargetedQuestions === 2);
  ok("vivaTargetingRate 50%", m.vivaTargetingRate === 50, m.vivaTargetingRate);
  const a = computePlanMetrics("A", [run({ flagged: true, matchedLines: ranges, vivaQuestions: [] })]);
  ok("flagged but no questions → 0", a.vivaTargetingRate === 0 && a.vivaFlaggedCases === 1);
}

// ---- computeMetrics keeps plan order
{
  const ms = computeMetrics(["C", "A"], [run({ plan: "A" }), run({ plan: "C" }), run({ plan: "C" })]);
  ok("computeMetrics order + split", ms[0]!.plan === "C" && ms[0]!.runs === 2 && ms[1]!.runs === 1);
}

// ---- resume / pacing
{
  const now = Date.UTC(2026, 11, 5, 15, 30, 0);
  ok("next midnight +1m", nextUtcMidnightPlus1m(now) === Date.UTC(2026, 11, 6, 0, 1, 0));
  ok("resume: retryAfter + 2s", computeResumeAt(now, { retryAfterMs: 30_000 }) === now + 32_000);
  ok("resume: daily w/o header → midnight", computeResumeAt(now, { dailyLimit: true }) === Date.UTC(2026, 11, 6, 0, 1, 0));
  ok("resume: fallback 1h", computeResumeAt(now, {}) === now + 3_600_000);
  ok("resume: floor 5s on first", computeResumeAt(now, { retryAfterMs: 0 }) === now + 5_000);
  ok("resume: floor escalates", computeResumeAt(now, { retryAfterMs: 0 }, 3) === now + 20_000);
  ok("resume: cap 36h", computeResumeAt(now, { retryAfterMs: 1e12 }) === now + 36 * 3_600_000);
  ok("pace ≥ 4s", paceMs(1) === 4_000 && paceMs(3) === 10_500 && paceMs(undefined) === 4_000);
}

// ---- parseRateLimit
{
  const now = 1_765_000_000_000;
  const h = (o: Record<string, string>) => new Headers(o);
  ok("Retry-After seconds", parseRateLimit(h({ "retry-after": "12" }), "", now).retryAfterMs === 12_000);
  ok("X-RateLimit-Reset epoch ms", parseRateLimit(h({ "x-ratelimit-reset": String(now + 5_000) }), "", now).retryAfterMs === 5_000);
  ok("X-RateLimit-Reset epoch s", parseRateLimit(h({ "x-ratelimit-reset": String(now / 1000 + 7) }), "", now).retryAfterMs === 7_000);
  const body = JSON.stringify({
    error: {
      message: "Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day",
      code: 429,
      metadata: { headers: { "X-RateLimit-Limit": "50", "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": String(now + 3_600_000) } },
    },
  });
  const r = parseRateLimit(h({}), body, now);
  ok("OpenRouter body: daily + reset from metadata", r.dailyLimit && r.retryAfterMs === 3_600_000, r);
  const pm = parseRateLimit(null, JSON.stringify({ error: { message: "Rate limit exceeded: free-models-per-min." } }), now);
  ok("per-minute not daily, no reset", !pm.dailyLimit && pm.retryAfterMs === undefined, pm);
}

// ---- CSV
ok("csv escaping", toCsv(["a", "b"], [["x,y", 'q"z'], [1.23456, null]]) === 'a,b\r\n"x,y","q""z"\r\n1.235,\r\n');

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
