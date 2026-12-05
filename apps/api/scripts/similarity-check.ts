import { writeFileSync } from "node:fs";
import type { SimilarityScanRequest } from "@code-arena/shared";
import { computeMockResults } from "../src/similarity/mock";

let fail = 0;
const ok = (cond: boolean, name: string, extra?: unknown) => {
  if (!cond) fail++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${cond ? "" : " " + JSON.stringify(extra)}`);
};
const run = (language: "cpp" | "python", template: string, codes: string[]) =>
  computeMockResults(
    { assignment_id: "A1", language, template_code: template, submissions: codes.map((c, i) => ({ submission_id: `s${i + 1}`, student_id: `sv${i + 1}`, source_code: c })) },
    { scanId: "scan_test", reportBaseUrl: "http://x/api/mock/1.1" },
  );

export const PY_A = `# Tinh tong cac so chan lon hon nguong
def tong_chan(arr, nguong):
    total = 0
    for x in arr:
        if x % 2 == 0 and x > nguong:
            total += x
        else:
            total -= 0
    return total


def main():
    n = int(input())
    arr = list(map(int, input().split()))
    nguong = int(input())
    kq = tong_chan(arr, nguong)
    if kq > 100:
        print("lon", kq)
    else:
        print("nho", kq)


main()
`;
// A with renamed variables, changed formatting, added comments
export const PY_B = `def sum_even(values, limit):
    s = 0

    for v in values:
        if v % 2 == 0 and v > limit:
            s += v   # cong don
        else:
            s -= 0
    return s
def solve():
    count = int(input())
    data = list(map(int, input().split()))
    limit = int(input())
    res = sum_even(data, limit)
    if res > 100:
        print("lon", res)
    else:
        print("nho", res)
solve()
`;
// independent submission
export const PY_C = `import sys
data = sys.stdin.read().split()
n = int(data[0])
nums = [int(t) for t in data[1:1 + n]]
t = int(data[1 + n])
answer = sum(v for v in nums if not v & 1 and v > t)
print("lon" if answer > 100 else "nho", answer)
`;

const CPP_A = `#include <bits/stdc++.h>
using namespace std;
// dem so nguyen to
bool isPrime(int n) {
    if (n < 2) return false;
    for (int i = 2; i * i <= n; i++) {
        if (n % i == 0) return false;
    }
    return true;
}
int main() {
    int n;
    cin >> n;
    int cnt = 0;
    for (int i = 1; i <= n; i++) {
        if (isPrime(i)) cnt++;
    }
    cout << cnt << endl;
    return 0;
}
`;
const CPP_B = `#include <iostream>
using namespace std;
bool kt(int x){ if(x<2) return false;
  for(int d=2; d*d<=x; d++){ if(x%d==0) return false; }
  return true; }
int main(){ int m; cin>>m; int dem=0;
  for(int k=1;k<=m;k++){ if(kt(k)) dem++; }
  cout<<dem<<endl; return 0; }
`;
const CPP_C = `#include <bits/stdc++.h>
using namespace std;
int main() {
    int n; scanf("%d", &n);
    vector<bool> sieve(n + 1, true);
    int total = 0;
    for (int i = 2; i <= n; i++) {
        if (sieve[i]) {
            total++;
            for (long long j = (long long)i * i; j <= n; j += i) sieve[j] = false;
        }
    }
    printf("%d\\n", total);
}
`;

if (process.argv[1]?.endsWith("sim-check.mjs") || process.argv[1]?.includes("similarity-check")) {
  const r = run("python", "", [PY_A, PY_B, PY_C]);
  ok(r[0]!.max_similarity >= 80 && r[0]!.risk_level === "high" && r[0]!.matched_with_submission_id === "s2", "python renamed copy -> high", r[0]);
  ok(r[1]!.risk_level === "high" && r[1]!.matched_with_submission_id === "s1", "python copy symmetric", r[1]);
  ok(r[0]!.matched_lines.length > 0 && r[0]!.matched_lines.length <= 5 && r[0]!.matched_lines.every((m) => m.from_line <= m.to_line), "python line ranges", r[0]!.matched_lines);
  ok(r[2]!.risk_level !== "high" && r[2]!.max_similarity < 50, "python independent not high", r[2]);
  ok(r[0]!.report_url === "http://x/api/mock/1.1/reports/scan_test/s1", "report_url", r[0]!.report_url);
  ok(/dòng/.test(r[0]!.ai_explanation) && /%/.test(r[0]!.ai_explanation), "explanation VN", r[0]!.ai_explanation);

  const c = run("cpp", "", [CPP_A, CPP_B, CPP_C]);
  ok(c[0]!.risk_level === "high" && c[0]!.matched_with_submission_id === "s2", "cpp renamed copy -> high", c[0]);
  ok(c[2]!.risk_level !== "high", "cpp independent not high", c[2]);

  const t = run("python", PY_A, [PY_A, PY_B]);
  ok(t[0]!.max_similarity === 0 && t[0]!.risk_level === "low" && t[0]!.matched_with_submission_id === null, "template ignored (identical to template)", t[0]);

  const trivial = run("python", "", ["a, b = map(int, input().split())\nprint(a + b)\n", "x, y = map(int, input().split())\nprint(x + y)\n", "p,q=map(int,input().split())\nprint(p+q)\n"]);
  ok(trivial.every((x) => x.risk_level !== "high"), "trivial a+b programs not high", trivial.map((x) => x.max_similarity));

  const single = run("python", "", [PY_A]);
  ok(single[0]!.max_similarity === 0 && single[0]!.risk_level === "low" && single[0]!.matched_with_submission_id === null && single[0]!.matched_lines.length === 0, "single -> 0/low", single[0]);

  const empty = run("cpp", "", ["", "int main(){}"]);
  ok(empty.every((x) => x.max_similarity === 0), "empty code safe", empty);

  // Generates docs/nhom-1.1-mock-response.json
  const out = process.argv[2];
  if (out) {
    const request: SimilarityScanRequest = {
      assignment_id: "BT-PY-01",
      language: "python",
      template_code: "def main():\n    pass\n\n\nmain()\n",
      submissions: [
        { submission_id: "sub-001", student_id: "SV001", source_code: PY_A },
        { submission_id: "sub-002", student_id: "SV002", source_code: PY_B },
        { submission_id: "sub-003", student_id: "SV003", source_code: PY_C },
      ],
    };
    const results = computeMockResults(request, { scanId: "scan_8f3a1c2d", reportBaseUrl: "https://app.example.com/api/mock/1.1" });
    const doc = {
      _note: "Agreed example between Group 1.2 and Group 1.1. Header: X-API-Key. Generated by the mock (apps/api/scripts/similarity-check.ts).",
      create_scan: { method: "POST", path: "/api/v1/similarity/scans", request },
      create_scan_response: { http_status: 202, body: { scan_id: "scan_8f3a1c2d", status: "processing" } },
      get_scan_processing: { method: "GET", path: "/api/v1/similarity/scans/scan_8f3a1c2d", body: { scan_id: "scan_8f3a1c2d", status: "processing" } },
      get_scan_done: { method: "GET", path: "/api/v1/similarity/scans/scan_8f3a1c2d", body: { scan_id: "scan_8f3a1c2d", status: "done", results } },
    };
    writeFileSync(out, JSON.stringify(doc, null, 2) + "\n");
    console.log("wrote", out);
  }
  console.log(fail ? `${fail} FAILED` : "ALL PASSED");
  process.exit(fail ? 1 : 0);
}
