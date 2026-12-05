import type { SettingsValues, SimilarityScanAccepted, SimilarityScanRequest, SimilarityScanResponse } from "@code-arena/shared";
import type { Db } from "../db/client";
import { HttpSimilarityClient } from "./http";
import { createMockScan, getMockScan } from "./mock-store";
import { SimilarityError, type SimilarityClient } from "./types";

export * from "./types";

/** Call the mock logic directly (not over HTTP). */
export class MockSimilarityClient implements SimilarityClient {
  constructor(
    private readonly db: Db,
    private readonly appUrl: string,
  ) {}
  createScan(req: SimilarityScanRequest): Promise<SimilarityScanAccepted> {
    return createMockScan(this.db, req, this.appUrl);
  }
  async getScan(scanId: string): Promise<SimilarityScanResponse> {
    const r = await getMockScan(this.db, scanId);
    if (!r) throw new SimilarityError(`Không tìm thấy scan ${scanId}`, "bad_response");
    return r;
  }
}

export function createSimilarityClient(cfg: SettingsValues["similarity"], deps: { db: Db; appUrl: string }): SimilarityClient {
  return cfg.useMock ? new MockSimilarityClient(deps.db, deps.appUrl) : new HttpSimilarityClient(cfg.baseUrl, cfg.apiKey);
}
