import { type SimilarityScanAccepted, type SimilarityScanRequest, type SimilarityScanResponse, similarityScanResponseSchema } from "@code-arena/shared";
import { SimilarityError, type SimilarityClient } from "./types";

export class HttpSimilarityClient implements SimilarityClient {
  private readonly baseUrl: string;
  constructor(
    baseUrl: string,
    private readonly apiKey: string,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  private async call(path: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
    if (!this.baseUrl || !this.apiKey) throw new SimilarityError("Chưa cấu hình baseUrl/apiKey của Nhóm 1.1", "config");
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: { "content-type": "application/json", accept: "application/json", "X-API-Key": this.apiKey },
      });
    } catch (e) {
      throw new SimilarityError(`Không kết nối được API Nhóm 1.1: ${e instanceof Error ? e.message : e}`, "unavailable");
    }
    if (res.status === 401 || res.status === 403) throw new SimilarityError(`API Nhóm 1.1 từ chối khoá (HTTP ${res.status})`, "config");
    if (res.status >= 500) throw new SimilarityError(`API Nhóm 1.1 lỗi (HTTP ${res.status})`, "unavailable");
    if (res.status === 404) throw new SimilarityError("Không tìm thấy scan (HTTP 404)", "bad_response");
    if (!res.ok && res.status !== 202) throw new SimilarityError(`API Nhóm 1.1 trả HTTP ${res.status}`, "bad_response");
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new SimilarityError("API Nhóm 1.1 trả JSON không hợp lệ", "bad_response");
    }
    return { status: res.status, body };
  }

  async createScan(req: SimilarityScanRequest): Promise<SimilarityScanAccepted> {
    const { status, body: raw } = await this.call("/api/v1/similarity/scans", { method: "POST", body: JSON.stringify(req) });
    if (status !== 202) throw new SimilarityError(`Mong đợi HTTP 202, nhận ${status}`, "bad_response");
    const body = (raw ?? {}) as Record<string, unknown>;
    if (typeof body.scan_id !== "string" || !body.scan_id) throw new SimilarityError("Phản hồi tạo scan thiếu scan_id", "bad_response");
    return { scan_id: body.scan_id, status: "processing" };
  }

  async getScan(scanId: string): Promise<SimilarityScanResponse> {
    const { body } = await this.call(`/api/v1/similarity/scans/${encodeURIComponent(scanId)}`, { method: "GET" });
    const parsed = similarityScanResponseSchema.safeParse(body);
    if (!parsed.success) throw new SimilarityError(`Phản hồi scan sai schema: ${parsed.error.issues[0]?.message ?? "?"}`, "bad_response");
    return parsed.data;
  }
}
