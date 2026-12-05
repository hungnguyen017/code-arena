import {
  isPlagiarismFlagged,
  type Dataset,
  type DatasetAssignment,
  type DatasetCategory,
  type DatasetItem,
  type MatchedLines,
  type RiskLevel,
} from "@code-arena/shared";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import type { Db } from "../db/client";
import {
  assignments,
  datasetItems,
  groundTruthScores,
  rubricCriteria,
  similarityResults,
  similarityScans,
  submissions,
} from "../db/schema";
import { plagiarismRuleFor } from "../grading/queries";
import { getSettings } from "../lib/settings";

export type RubricRow = { id: string; key: string; name: string; description: string; maxPoints: number };

/** Full data of one dataset submission (DatasetItem + the parts needed for metrics). */
export type DatasetItemFull = DatasetItem & { matchedLines: MatchedLines[] };

export type LoadedDataset = {
  assignments: DatasetAssignment[];
  items: DatasetItemFull[];
  rubricByAssignment: Map<string, RubricRow[]>;
};

/**
 * Experiment dataset: submissions that have a dataset_items row (belonging to an is_dataset assignment or not yet marked).
 * Duplicates come from the assignment's latest 'done' scan; flagged per the assignment's / Settings rules.
 * `submissionIds` (optional): load only these submissions.
 */
export async function loadDataset(db: Db, env: Env, opts: { submissionIds?: string[] } = {}): Promise<LoadedDataset> {
  if (opts.submissionIds && opts.submissionIds.length === 0) {
    return { assignments: [], items: [], rubricByAssignment: new Map() };
  }
  const rows = await db
    .select({
      submissionId: datasetItems.submissionId,
      label: datasetItems.label,
      category: datasetItems.category,
      inConsistencySet: datasetItems.inConsistencySet,
      assignmentId: submissions.assignmentId,
      verdict: submissions.verdict,
      passed: submissions.passed,
      total: submissions.total,
      language: submissions.language,
    })
    .from(datasetItems)
    .innerJoin(submissions, eq(submissions.id, datasetItems.submissionId))
    .where(opts.submissionIds ? inArray(datasetItems.submissionId, opts.submissionIds) : undefined);

  const itemAssignmentIds = [...new Set(rows.map((r) => r.assignmentId))];
  if (opts.submissionIds && !itemAssignmentIds.length) return { assignments: [], items: [], rubricByAssignment: new Map() };
  const assignmentRows = await db
    .select()
    .from(assignments)
    .where(
      opts.submissionIds
        ? inArray(assignments.id, itemAssignmentIds)
        : itemAssignmentIds.length
          ? or(eq(assignments.isDataset, true), inArray(assignments.id, itemAssignmentIds))
          : eq(assignments.isDataset, true),
    )
    .orderBy(asc(assignments.code));
  const aIds = assignmentRows.map((a) => a.id);

  const rubricRows = aIds.length
    ? await db
        .select({
          id: rubricCriteria.id,
          assignmentId: rubricCriteria.assignmentId,
          key: rubricCriteria.key,
          name: rubricCriteria.name,
          description: rubricCriteria.description,
          maxPoints: rubricCriteria.maxPoints,
        })
        .from(rubricCriteria)
        .where(inArray(rubricCriteria.assignmentId, aIds))
        .orderBy(asc(rubricCriteria.ord))
    : [];
  const rubricByAssignment = new Map<string, RubricRow[]>();
  for (const r of rubricRows) {
    const list = rubricByAssignment.get(r.assignmentId) ?? [];
    list.push({ id: r.id, key: r.key, name: r.name, description: r.description, maxPoints: r.maxPoints });
    rubricByAssignment.set(r.assignmentId, list);
  }

  const subIds = rows.map((r) => r.submissionId);
  const gtRows = subIds.length
    ? await db.select().from(groundTruthScores).where(inArray(groundTruthScores.submissionId, subIds))
    : [];
  const gtBySub = new Map<string, Map<string, number>>();
  for (const g of gtRows) {
    const m = gtBySub.get(g.submissionId) ?? new Map<string, number>();
    m.set(g.criterionId, g.points);
    gtBySub.set(g.submissionId, m);
  }

  // Latest 'done' scan per (assignment, language) — each language is scanned separately -> results for the dataset submissions.
  const scanIds: string[] = [];
  if (aIds.length) {
    const scans = await db
      .selectDistinctOn([similarityScans.assignmentId, similarityScans.language], { id: similarityScans.id })
      .from(similarityScans)
      .where(and(inArray(similarityScans.assignmentId, aIds), eq(similarityScans.status, "done")))
      .orderBy(similarityScans.assignmentId, similarityScans.language, desc(similarityScans.requestedAt), desc(similarityScans.id));
    scanIds.push(...scans.map((s) => s.id));
  }
  const simRows =
    scanIds.length && subIds.length
      ? await db
          .select()
          .from(similarityResults)
          .where(and(inArray(similarityResults.scanId, scanIds), inArray(similarityResults.submissionId, subIds)))
      : [];
  const simBySub = new Map<string, (typeof simRows)[number]>();
  for (const r of simRows) simBySub.set(r.submissionId, r);

  const global = await getSettings(db, env, "plagiarism");
  const rules = new Map<string, Awaited<ReturnType<typeof plagiarismRuleFor>>>();
  for (const id of aIds) rules.set(id, await plagiarismRuleFor(db, id, global));

  const aById = new Map(assignmentRows.map((a) => [a.id, a]));
  const items: DatasetItemFull[] = [];
  for (const r of rows) {
    const a = aById.get(r.assignmentId);
    if (!a) continue;
    const rubric = rubricByAssignment.get(a.id) ?? [];
    const scores = gtBySub.get(r.submissionId);
    const complete = rubric.length > 0 && !!scores && rubric.every((c) => scores.has(c.id));
    const groundTruth = complete ? Object.fromEntries(rubric.map((c) => [c.key, scores!.get(c.id)!])) : null;
    const sim = simBySub.get(r.submissionId);
    const similarity = sim ? { maxSimilarity: sim.maxSimilarity, riskLevel: sim.riskLevel as RiskLevel } : null;
    const flagged = sim
      ? isPlagiarismFlagged({ risk_level: sim.riskLevel as RiskLevel, max_similarity: sim.maxSimilarity }, rules.get(a.id)!)
      : false;
    items.push({
      submissionId: r.submissionId,
      assignmentId: a.id,
      assignmentCode: a.code,
      language: r.language,
      label: r.label,
      category: (r.category as DatasetCategory | null) ?? null,
      verdict: r.verdict,
      passed: r.passed,
      total: r.total,
      similarity,
      flagged,
      groundTruth,
      groundTruthTotal: groundTruth ? Object.values(groundTruth).reduce((s, x) => s + x, 0) : null,
      inConsistencySet: r.inConsistencySet,
      matchedLines: sim ? ((sim.matchedLines as MatchedLines[] | null) ?? []) : [],
    });
  }
  items.sort(
    (x, y) =>
      x.assignmentCode.localeCompare(y.assignmentCode) ||
      x.label.localeCompare(y.label, undefined, { numeric: true }) ||
      x.submissionId.localeCompare(y.submissionId),
  );

  const counts = new Map<string, { n: number; gt: number }>();
  for (const it of items) {
    const c = counts.get(it.assignmentId) ?? { n: 0, gt: 0 };
    c.n++;
    if (it.groundTruth) c.gt++;
    counts.set(it.assignmentId, c);
  }
  const datasetAssignments: DatasetAssignment[] = assignmentRows.map((a) => ({
    id: a.id,
    code: a.code,
    title: a.title,
    languages: a.languages,
    rubric: rubricByAssignment.get(a.id) ?? [],
    itemCount: counts.get(a.id)?.n ?? 0,
    groundTruthCount: counts.get(a.id)?.gt ?? 0,
  }));

  return { assignments: datasetAssignments, items, rubricByAssignment };
}

/** Strip internal fields before returning from the API. */
export function publicItem(it: DatasetItemFull): DatasetItem {
  const { matchedLines: _m, ...rest } = it;
  return rest;
}

export function publicDataset(d: LoadedDataset): Dataset {
  return { assignments: d.assignments, items: d.items.map(publicItem) };
}
