/**
 * Bridge for build.py: uses the backend's exact driver and similarity algorithm for local checks.
 * build.py bundles this file with esbuild and runs it with node; it reads one JSON command from stdin:
 *
 *   {"cmd": "wrap", "language": "python"|"cpp", "signature": {...}, "code": "..."}
 *       → prints JSON {ceMarker, precheck, code}: code = the complete program (student code + driver), identical to
 *         the version sent to the sandbox; precheck = statically detected CE error (e.g. C++ defines its own main) or null.
 *   {"cmd": "normalize", "signature": {...}, "input": "...", "expectedOutput": "..."}
 *       → prints the JSON result of normalizeTestCase (the canonical form the backend stores).
 *   {"cmd": "template", "language": "python"|"cpp", "signature": {...}}
 *       → prints the starter code (templateFor), a raw string, not JSON.
 *   {"cmd": "similarity", "request": SimilarityScanRequest}
 *       → prints the JSON result of the Group 1.1 mock (no network, no LLM calls).
 */
import { readFileSync } from "node:fs";
import { normalizeTestCase, templateFor } from "../../../../packages/shared/src/signature";
import { CE_MARKER, driverPrecheck, wrapWithDriver } from "../../src/sandbox/driver";
import { computeMockResults } from "../../src/similarity/mock";

const req = JSON.parse(readFileSync(0, "utf8"));
let out: string;
switch (req.cmd) {
  case "wrap":
    // {ceMarker, precheck: static CE error or null, code: program with the driver attached}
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
    throw new Error(`invalid command: ${req.cmd}`);
}
process.stdout.write(out);
