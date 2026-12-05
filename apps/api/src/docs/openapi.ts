import {
  assignmentInputSchema,
  datasetItemPatchSchema,
  experimentInputSchema,
  gradeUpdateInputSchema,
  groundTruthInputSchema,
  runInputSchema,
  settingsSections,
  settingsUpdateSchema,
  submitInputSchema,
} from "@code-arena/shared";
import { z } from "zod";

/**
 * Tài liệu OpenAPI 3.1 cho /api (giao diện Swagger UI ở /api/docs). Body request lấy trực tiếp từ các zod schema dùng để validate,
 * nên luôn khớp với code. Response mô tả ngắn (kiểu TypeScript ở packages/shared).
 * Khi thêm route mới: thêm một dòng vào ROUTES.
 */

type Access = "public" | "user" | "teacher" | "apiKey";

type Route = {
  method: "get" | "post" | "put" | "patch" | "delete";
  path: string;
  tag: string;
  summary: string;
  access: Access;
  body?: z.ZodType;
  /** Mô tả response 2xx (tên type trong packages/shared nếu có). */
  returns?: string;
  status?: number;
  query?: Record<string, string>;
};

const jsonSchema = (s: z.ZodType) => z.toJSONSchema(s, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;

const settingsBody = z.union(settingsSections.map((s) => settingsUpdateSchema(s)) as unknown as [z.ZodType, z.ZodType]);

const ROUTES: Route[] = [
  { method: "get", path: "/health", tag: "Hệ thống", summary: "Kiểm tra server", access: "public", returns: "{ ok: true }" },

  { method: "get", path: "/auth/google", tag: "Đăng nhập", summary: "Chuyển sang trang đăng nhập Google", access: "public", status: 302 },
  { method: "get", path: "/auth/google/callback", tag: "Đăng nhập", summary: "Google gọi về sau khi đăng nhập (tạo session)", access: "public", status: 302 },
  { method: "get", path: "/auth/me", tag: "Đăng nhập", summary: "Người dùng hiện tại", access: "user", returns: "Me" },
  { method: "post", path: "/auth/logout", tag: "Đăng nhập", summary: "Đăng xuất", access: "user", returns: "{ ok: true }" },

  { method: "get", path: "/settings", tag: "Cài đặt", summary: "Đọc cấu hình (API key bị che)", access: "teacher", returns: "PublicSettings" },
  {
    method: "put",
    path: "/settings/{section}",
    tag: "Cài đặt",
    summary: `Lưu một mục cấu hình (${settingsSections.join(", ")}). Secret: bỏ trống = giữ, chuỗi = đặt mới, null = xoá`,
    access: "teacher",
    body: settingsBody,
    returns: "PublicSettings",
  },
  { method: "post", path: "/settings/test/llm", tag: "Cài đặt", summary: "Test kết nối LLM (trả danh sách model)", access: "teacher", returns: "SettingsTestResult" },
  { method: "post", path: "/settings/test/sandbox", tag: "Cài đặt", summary: "Test sandbox (chạy Hello World)", access: "teacher", returns: "SettingsTestResult" },
  { method: "post", path: "/settings/test/similarity", tag: "Cài đặt", summary: "Test kết nối Nhóm 1.1", access: "teacher", returns: "SettingsTestResult" },

  { method: "get", path: "/assignments", tag: "Bài tập", summary: "Danh sách bài tập (SV không thấy bài thực nghiệm)", access: "user", returns: "AssignmentSummary[]" },
  { method: "post", path: "/assignments", tag: "Bài tập", summary: "Tạo bài tập", access: "teacher", body: assignmentInputSchema, returns: "AssignmentDetail", status: 201 },
  { method: "get", path: "/assignments/{id}", tag: "Bài tập", summary: "Chi tiết (SV: chỉ test mẫu, không có lời giải mẫu)", access: "user", returns: "AssignmentDetail" },
  { method: "put", path: "/assignments/{id}", tag: "Bài tập", summary: "Sửa bài tập (test/rubric có id = cập nhật)", access: "teacher", body: assignmentInputSchema, returns: "AssignmentDetail" },
  { method: "delete", path: "/assignments/{id}", tag: "Bài tập", summary: "Xoá bài tập", access: "teacher", returns: "{ ok: true }" },

  { method: "post", path: "/assignments/{id}/run", tag: "Bài nộp", summary: "Chạy thử với test mẫu (không lưu)", access: "user", body: runInputSchema, returns: "RunResult" },
  { method: "post", path: "/assignments/{id}/submissions", tag: "Bài nộp", summary: "Nộp bài (chấm bất đồng bộ)", access: "user", body: submitInputSchema, returns: "{ id }", status: 201 },
  { method: "get", path: "/assignments/{id}/submissions", tag: "Bài nộp", summary: "Lịch sử nộp (GV: tất cả, SV: của mình)", access: "user", returns: "SubmissionListItem[]" },
  { method: "get", path: "/submissions/{id}", tag: "Bài nộp", summary: "Kết quả test, chỉ số code, điểm + nhận xét AI", access: "user", returns: "SubmissionDetail" },

  { method: "post", path: "/assignments/{id}/grade", tag: "Chấm điểm AI", summary: "Chấm bài: quét Nhóm 1.1 rồi AI chấm từng bài mới nhất", access: "teacher", returns: "{ instanceId }", status: 202 },
  { method: "get", path: "/assignments/{id}/grading", tag: "Chấm điểm AI", summary: "Tiến độ chấm", access: "teacher", returns: "AssignmentGradingState" },
  { method: "get", path: "/assignments/{id}/gradebook", tag: "Chấm điểm AI", summary: "Bảng điểm", access: "teacher", returns: "GradebookRow[]" },
  { method: "patch", path: "/grades/{submissionId}", tag: "Chấm điểm AI", summary: "Duyệt / sửa điểm", access: "teacher", body: gradeUpdateInputSchema, returns: "GradeView" },

  { method: "get", path: "/experiments/dataset", tag: "Thực nghiệm", summary: "Bộ dữ liệu thực nghiệm", access: "teacher", returns: "Dataset" },
  { method: "put", path: "/experiments/dataset/items/{submissionId}/ground-truth", tag: "Thực nghiệm", summary: "Nhập điểm chuẩn (chấm tay)", access: "teacher", body: groundTruthInputSchema, returns: "DatasetItem" },
  { method: "patch", path: "/experiments/dataset/items/{submissionId}", tag: "Thực nghiệm", summary: "Đổi loại bài / tập ổn định", access: "teacher", body: datasetItemPatchSchema, returns: "DatasetItem" },
  { method: "post", path: "/experiments/dataset/{assignmentId}/scan", tag: "Thực nghiệm", summary: "Quét lại Nhóm 1.1 (không chấm)", access: "teacher", returns: "{ instanceId }", status: 202 },
  { method: "get", path: "/experiments", tag: "Thực nghiệm", summary: "Danh sách thực nghiệm", access: "teacher", returns: "ExperimentSummary[]" },
  { method: "post", path: "/experiments", tag: "Thực nghiệm", summary: "Chạy thực nghiệm A/B/C", access: "teacher", body: experimentInputSchema, returns: "ExperimentSummary", status: 201 },
  { method: "get", path: "/experiments/{id}", tag: "Thực nghiệm", summary: "Kết quả + chỉ số", access: "teacher", returns: "ExperimentDetail" },
  { method: "delete", path: "/experiments/{id}", tag: "Thực nghiệm", summary: "Xoá (không khi đang chạy)", access: "teacher", returns: "{ ok: true }" },
  { method: "post", path: "/experiments/{id}/cancel", tag: "Thực nghiệm", summary: "Huỷ", access: "teacher", returns: "ExperimentSummary" },
  { method: "get", path: "/experiments/{id}/export.csv", tag: "Thực nghiệm", summary: "Xuất CSV", access: "teacher", returns: "text/csv" },

  {
    method: "post",
    path: "/mock/1.1/api/v1/similarity/scans",
    tag: "Mock Nhóm 1.1",
    summary: "Gửi danh sách bài nộp để quét tương đồng",
    access: "apiKey",
    body: z.object({
      assignment_id: z.string(),
      language: z.enum(["cpp", "python"]),
      template_code: z.string(),
      submissions: z.array(z.object({ submission_id: z.string(), student_id: z.string(), source_code: z.string() })),
    }),
    returns: "{ scan_id, status: \"processing\" }",
    status: 202,
  },
  { method: "get", path: "/mock/1.1/api/v1/similarity/scans/{scanId}", tag: "Mock Nhóm 1.1", summary: "Kết quả quét (processing → done)", access: "apiKey", returns: "SimilarityScanResponse" },
  { method: "get", path: "/mock/1.1/reports/{scanId}/{submissionId}", tag: "Mock Nhóm 1.1", summary: "Trang báo cáo so sánh (HTML)", access: "public", returns: "text/html" },
];

const ACCESS_NOTE: Record<Access, string> = {
  public: "Công khai.",
  user: "Cần đăng nhập (GV hoặc SV).",
  teacher: "Chỉ giảng viên.",
  apiKey: "Header `X-API-Key` (giả lập Nhóm 1.1).",
};

export function buildOpenApi(serverUrl: string) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of ROUTES) {
    const params = [...r.path.matchAll(/\{(\w+)\}/g)].map((m) => ({
      name: m[1],
      in: "path",
      required: true,
      schema: { type: "string" },
      ...(m[1] === "section" ? { schema: { type: "string", enum: [...settingsSections] } } : {}),
    }));
    const status = String(r.status ?? 200);
    paths[r.path] ??= {};
    paths[r.path]![r.method] = {
      tags: [r.tag],
      summary: r.summary,
      description: ACCESS_NOTE[r.access] + (r.returns ? ` Trả về: \`${r.returns}\` (packages/shared).` : ""),
      ...(params.length ? { parameters: params } : {}),
      ...(r.body ? { requestBody: { required: true, content: { "application/json": { schema: jsonSchema(r.body) } } } } : {}),
      security: r.access === "public" ? [] : r.access === "apiKey" ? [{ apiKey: [] }] : [{ session: [] }],
      responses: {
        [status]: { description: r.returns ?? "OK" },
        ...(r.body ? { "400": { description: "validation_error — `{ error, issues }`" } } : {}),
        ...(r.access === "user" || r.access === "teacher" ? { "401": { description: "Chưa đăng nhập" } } : {}),
        ...(r.access === "teacher" ? { "403": { description: "Không phải giảng viên" } } : {}),
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Code Arena API",
      version: "1.0.0",
      description:
        "API của Code Arena (Nhóm 1.2 — AI chấm điểm mã nguồn). Đăng nhập trên web trước; cookie phiên `ca_session` được gửi kèm khi gọi thử từ trang này.",
    },
    servers: [{ url: `${serverUrl}/api` }],
    tags: [...new Set(ROUTES.map((r) => r.tag))].map((name) => ({ name })),
    components: {
      securitySchemes: {
        session: { type: "apiKey", in: "cookie", name: "ca_session" },
        apiKey: { type: "apiKey", in: "header", name: "X-API-Key" },
      },
    },
    paths,
  };
}

export const DOCS_HTML = `<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Code Arena API</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css" />
    <style>body { margin: 0 } .swagger-ui .topbar { display: none }</style>
  </head>
  <body>
    <div id="docs"></div>
    <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      SwaggerUIBundle({
        url: "/api/openapi.json",
        dom_id: "#docs",
        withCredentials: true,
        docExpansion: "list",
        defaultModelsExpandDepth: -1,
        tryItOutEnabled: false,
        persistAuthorization: true,
      });
    </script>
  </body>
</html>`;
