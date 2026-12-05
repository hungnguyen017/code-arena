import type { SimilarityResult, SimilarityScanAccepted, SimilarityScanRequest, SimilarityScanResponse } from "@code-arena/shared";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { mockSimilarityScans } from "../db/schema";
import { computeMockResults } from "./mock";

/** The mock "processes" for 6 seconds so the polling flow is genuinely exercised. */
export const MOCK_PROCESSING_MS = 6000;

export const mockReportBase = (appUrl: string) => `${appUrl.replace(/\/$/, "")}/api/mock/1.1`;

export async function createMockScan(db: Db, request: SimilarityScanRequest, appUrl: string): Promise<SimilarityScanAccepted> {
  const scanId = `scan_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const results = computeMockResults(request, { scanId, reportBaseUrl: mockReportBase(appUrl) });
  await db.insert(mockSimilarityScans).values({
    id: scanId,
    request,
    results,
    readyAt: new Date(Date.now() + MOCK_PROCESSING_MS),
  });
  return { scan_id: scanId, status: "processing" };
}

export async function getMockScanRow(db: Db, id: string) {
  const [row] = await db.select().from(mockSimilarityScans).where(eq(mockSimilarityScans.id, id)).limit(1);
  if (!row) return null;
  return {
    id: row.id,
    request: row.request as SimilarityScanRequest,
    results: row.results as SimilarityResult[],
    ready: row.readyAt.getTime() <= Date.now(),
  };
}

export async function getMockScan(db: Db, id: string): Promise<SimilarityScanResponse | null> {
  const row = await getMockScanRow(db, id);
  if (!row) return null;
  return row.ready ? { scan_id: row.id, status: "done", results: row.results } : { scan_id: row.id, status: "processing" };
}
