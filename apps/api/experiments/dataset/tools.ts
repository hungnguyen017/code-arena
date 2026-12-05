/**
 * Cầu nối cho build.py: dùng đúng driver và thuật toán trùng lặp của backend khi kiểm tra cục bộ.
 * build.py tự bundle file này bằng esbuild rồi chạy bằng node; đọc một lệnh JSON từ stdin:
 *
 *   {"cmd": "wrap", "language": "python"|"cpp", "signature": {...}, "code": "..."}
 *       → in JSON {ceMarker, precheck, code}: code = chương trình hoàn chỉnh (code SV + driver), giống hệt
 *         bản gửi sandbox; precheck = lỗi CE phát hiện tĩnh (vd C++ tự viết main) hoặc null.
 *   {"cmd": "normalize", "signature": {...}, "input": "...", "expectedOutput": "..."}
 *       → in JSON kết quả normalizeTestCase (dạng canonical mà backend lưu).
 *   {"cmd": "template", "language": "python"|"cpp", "signature": {...}}
 *       → in code khung (templateFor) — chuỗi thô, không phải JSON.
 *   {"cmd": "similarity", "request": SimilarityScanRequest}
 *       → in JSON kết quả Mock Nhóm 1.1 (không gọi mạng, không gọi LLM).
 */
import { readFileSync } from "node:fs";
import { normalizeTestCase, templateFor } from "../../../../packages/shared/src/signature";
import { CE_MARKER, driverPrecheck, wrapWithDriver } from "../../src/sandbox/driver";
import { computeMockResults } from "../../src/similarity/mock";

const req = JSON.parse(readFileSync(0, "utf8"));
let out: string;
switch (req.cmd) {
  case "wrap":
    // {ceMarker, precheck: lỗi CE tĩnh hoặc null, code: chương trình đã ghép driver}
    out = JSON.stringify({
      ceMarker: CE_MARKER,
      precheck: driverPrecheck(req.language, req.signature, req.code),
      code: wrapWithDriver(req.language, req.signature, req.code).code,
    });
    break;
  case "normalize":
    out = JSON.stringify(normalizeTestCase(req.signature, req.input, req.expectedOutput));
    break;
  case "template":
    out = templateFor(req.signature, req.language);
    break;
  case "similarity":
    out = JSON.stringify(computeMockResults(req.request, { scanId: "local", reportBaseUrl: "http://local" }));
    break;
  default:
    throw new Error(`lệnh không hợp lệ: ${req.cmd}`);
}
process.stdout.write(out);
