import type { SimilarityScanAccepted, SimilarityScanRequest, SimilarityScanResponse } from "@code-arena/shared";

/** Client for the Group 1.1 API (spec section 2). Two implementations: real HTTP and the Mock inside the same Worker. */
export interface SimilarityClient {
  /** POST /api/v1/similarity/scans → 202 */
  createScan(req: SimilarityScanRequest): Promise<SimilarityScanAccepted>;
  /** GET /api/v1/similarity/scans/{scan_id} */
  getScan(scanId: string): Promise<SimilarityScanResponse>;
}

export class SimilarityError extends Error {
  constructor(
    message: string,
    readonly kind: "config" | "unavailable" | "bad_response",
  ) {
    super(message);
    this.name = "SimilarityError";
  }
}
