import type { SimilarityScanAccepted, SimilarityScanRequest, SimilarityScanResponse } from "@code-arena/shared";

/** Client gọi API Nhóm 1.1 (đề bài mục 2). Có 2 cài đặt: HTTP thật và Mock trong cùng Worker. */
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
