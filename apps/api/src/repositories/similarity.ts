import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { similarityResults, similarityScans } from "../db/schema";
import type { Executor } from "./db";

export type ScanRow = typeof similarityScans.$inferSelect;
export type SimilarityResultRow = typeof similarityResults.$inferSelect;
export type SimilarityResultValues = Omit<typeof similarityResults.$inferInsert, "scanId">;
type Language = ScanRow["language"];

/** similarity_scans (one per language per scan run, sharing batch_id) and similarity_results. */
export function similarityRepository(db: Executor) {
  return {
    /** Scans of the most recent scan run. Empty if never scanned. */
    async latestBatch(assignmentId: string): Promise<ScanRow[]> {
      const [last] = await db
        .select({ batchId: similarityScans.batchId })
        .from(similarityScans)
        .where(eq(similarityScans.assignmentId, assignmentId))
        .orderBy(desc(similarityScans.requestedAt), desc(similarityScans.id))
        .limit(1);
      if (!last) return [];
      return db
        .select()
        .from(similarityScans)
        .where(and(eq(similarityScans.assignmentId, assignmentId), eq(similarityScans.batchId, last.batchId)))
        .orderBy(asc(similarityScans.language));
    },

    async findScan(id: string): Promise<ScanRow | undefined> {
      return db.query.similarityScans.findFirst({ where: eq(similarityScans.id, id) });
    },

    async findScanInBatch(batchId: string, language: Language): Promise<ScanRow | undefined> {
      return db.query.similarityScans.findFirst({
        where: and(eq(similarityScans.batchId, batchId), eq(similarityScans.language, language)),
      });
    },

    async insertProcessingScan(values: { assignmentId: string; batchId: string; language: Language; externalScanId: string }) {
      const [row] = await db
        .insert(similarityScans)
        .values({ ...values, status: "processing" })
        .returning({ id: similarityScans.id });
      return row!.id;
    },

    async insertFailedScan(values: { assignmentId: string; batchId: string; language: Language }, raw: unknown) {
      const [row] = await db
        .insert(similarityScans)
        .values({ ...values, status: "failed", completedAt: sql`now()`, raw })
        .returning({ id: similarityScans.id });
      return row!.id;
    },

    /** Marks a scan finished ('failed' | 'timeout'); `raw` is kept unless given. */
    async finishScan(id: string, status: "failed" | "timeout", raw?: unknown) {
      await db
        .update(similarityScans)
        .set({ status, completedAt: sql`now()`, ...(raw !== undefined ? { raw } : {}) })
        .where(eq(similarityScans.id, id));
    },

    /** Replaces a scan's results and marks it 'done' (one transaction). */
    async saveDoneScan(scanId: string, rows: SimilarityResultValues[], raw: unknown) {
      await db.transaction(async (tx) => {
        await tx.delete(similarityResults).where(eq(similarityResults.scanId, scanId));
        if (rows.length) await tx.insert(similarityResults).values(rows.map((r) => ({ ...r, scanId })));
        await tx
          .update(similarityScans)
          .set({ status: "done", completedAt: sql`now()`, raw })
          .where(eq(similarityScans.id, scanId));
      });
    },

    /** Results of the given submissions in the given scans, mapped by submission id. */
    async resultsByScans(scanIds: string[], submissionIds: string[]): Promise<Map<string, SimilarityResultRow>> {
      if (submissionIds.length === 0 || scanIds.length === 0) return new Map();
      const rows = await db
        .select()
        .from(similarityResults)
        .where(and(inArray(similarityResults.scanId, scanIds), inArray(similarityResults.submissionId, submissionIds)));
      return new Map(rows.map((r) => [r.submissionId, r]));
    },

    /** Most recent result for a submission across all scans. */
    async latestResult(submissionId: string): Promise<SimilarityResultRow | undefined> {
      const [row] = await db
        .select({ r: similarityResults })
        .from(similarityResults)
        .innerJoin(similarityScans, eq(similarityScans.id, similarityResults.scanId))
        .where(eq(similarityResults.submissionId, submissionId))
        .orderBy(desc(similarityScans.requestedAt), desc(similarityScans.id))
        .limit(1);
      return row?.r;
    },

    /** Result for a submission in the 'done' scan of a scan run. */
    async resultInBatch(batchId: string, submissionId: string): Promise<SimilarityResultRow | undefined> {
      const [row] = await db
        .select({ r: similarityResults })
        .from(similarityResults)
        .innerJoin(similarityScans, eq(similarityScans.id, similarityResults.scanId))
        .where(
          and(
            eq(similarityScans.batchId, batchId),
            eq(similarityScans.status, "done"),
            eq(similarityResults.submissionId, submissionId),
          ),
        )
        .limit(1);
      return row?.r;
    },
  };
}
