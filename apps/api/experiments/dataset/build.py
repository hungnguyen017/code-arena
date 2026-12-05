#!/usr/bin/env python3
"""
Sinh test case (tất định) cho bộ dữ liệu thực nghiệm và kiểm tra cục bộ các bài nộp — chế độ "viết hàm".

    python3 apps/api/experiments/dataset/build.py            # sinh lại testCases trong mọi assignment.json
    python3 apps/api/experiments/dataset/build.py --check    # chạy mọi bài nộp với test, so với expectedVerdict
        [--slack 1.5]   nhân giới hạn thời gian (máy chậm)
        [--only maxsub-py]

- Test = {"input": mảng JSON đối số, "expectedOutput": giá trị JSON trả về}, cả hai ở dạng canonical
  (giống normalizeTestCase của packages/shared/src/signature.ts).
- Input sinh bằng random.Random(seed cố định) → chạy lại cho kết quả y hệt.
- Mọi chương trình (lời giải mẫu lẫn bài nộp) đều được ghép driver bằng đúng wrapWithDriver của backend
  (apps/api/src/sandbox/driver.ts, qua tools.ts) → chạy cục bộ giống hệt sandbox. Expected output = output
  của referenceSolution đã ghép driver.
- --check còn chạy thuật toán Mock Nhóm 1.1 (apps/api/src/similarity/mock.ts) trên bài nộp của từng đề và kiểm
  tra bài chép + bài gốc ở mức 'high', các bài khác không 'high'.
- --check chỉ là kiểm tra nhanh trên máy (thời gian đo cục bộ, nhân hệ số --slack); kết quả chính thức là
  verdict của sandbox sau khi seed.
"""
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(ROOT, "../../../.."))
ASSIGNMENTS = ["maxsub-py", "pairs-py", "primes-cpp"]


def dumps(v):
    """JSON không khoảng trắng — trùng serializeValue với số nguyên / mảng số nguyên."""
    return json.dumps(v, separators=(",", ":"))


# ---------------------------------------------------------------- generators
# Mỗi generator trả về list (args, isSample, note); args là list đối số theo thứ tự tham số.

def gen_maxsub():
    rnd = random.Random(20261201)
    return [
        ([[-2, 1, -3, 4, -1, 2, 1, -5, 4]], True, "Mẫu 1"),
        ([[5, -2, 3, -10, 4]], True, "Mẫu 2"),
        ([[-8, -3, -6, -2, -5, -4]], False, "Biên: toàn số âm"),
        ([[10 ** 9]], False, "Biên: n = 1, số dương lớn nhất"),
        ([[-5]], False, "Biên: n = 1, số âm"),
        ([[0, -1, 0, -2, 0]], False, "Biên: đáp án bằng 0 (chỉ có 0 và số âm)"),
        ([[rnd.choice([-1, 1]) * rnd.randint(9 * 10 ** 8, 10 ** 9) for _ in range(1000)]], False,
         "Giá trị lớn |a_i| ~ 10^9, n = 1000 (tổng vượt 32-bit)"),
        ([[rnd.randint(-10 ** 4, 10 ** 4) for _ in range(20000)]], False, "Vừa: n = 20 000 ngẫu nhiên"),
        ([[rnd.randint(-10 ** 4, 10 ** 4) for _ in range(100000)]], False, "Lớn: n = 100 000 ngẫu nhiên"),
        ([[-rnd.randint(1, 10 ** 4) for _ in range(100000)]], False, "Lớn + biên: n = 100 000 toàn số âm"),
    ]


def gen_pairs():
    rnd = random.Random(20261202)
    big = [rnd.randint(1, 10 ** 9) for _ in range(1000)]
    big = big + [-x for x in rnd.sample(big, 1000)]
    rnd.shuffle(big)
    return [
        ([[1, 5, 7, 3, 5, 3], 8], True, "Mẫu 1"),
        ([[1, 1, 1, 1], 2], True, "Mẫu 2: các phần tử trùng nhau"),
        ([[5], 10], False, "Biên: n = 1"),
        ([[-1, -3, -2, -2, 0, -4], -4], False, "Biên: số âm và k âm"),
        ([[7] * 1000, 14], False, "Biên: 1000 phần tử bằng nhau, nums[i] = k/2"),
        ([[2, 4, 6, 8, 10, 12, 14], 1], False, "Không có cặp nào"),
        ([big, 0], False, "Giá trị lớn |nums[i]| ≤ 10^9, k = 0"),
        ([[rnd.randint(-1000, 1000) for _ in range(20000)], rnd.randint(-500, 500)], False,
         "Vừa: n = 20 000 ngẫu nhiên"),
        ([[rnd.randint(-10 ** 5, 10 ** 5) for _ in range(100000)], rnd.randint(-1000, 1000)], False,
         "Lớn: n = 100 000 ngẫu nhiên"),
        ([[rnd.randint(1, 5) for _ in range(100000)], 6], False,
         "Lớn: n = 100 000, nums[i] ∈ [1, 5] (đáp án ~10^9)"),
    ]


def gen_primes():
    rnd = random.Random(20261203)
    M = 10 ** 7

    def qs(pairs):
        return [[l for l, _ in pairs], [r for _, r in pairs]]

    def rand_range(lo, hi):
        a, b = rnd.randint(lo, hi), rnd.randint(lo, hi)
        return (min(a, b), max(a, b))

    return [
        (qs([(2, 10), (11, 20), (24, 28)]), True, "Mẫu 1"),
        (qs([(97, 97), (100, 200)]), True, "Mẫu 2"),
        (qs([(1, 1), (1, 2), (1, 100), (1, 1000000)]), False, "Biên: L = 1 (1 không phải số nguyên tố)"),
        (qs([(7, 7), (9973, 9973), (9999991, 9999991), (M, M), (2, 2), (4, 4)]), False, "Biên: L = R"),
        (qs([(1, M)]), False, "Biên: toàn bộ [1, 10^7]"),
        (qs([rand_range(2, 10 ** 4) for _ in range(100)]), False, "Nhỏ: 100 truy vấn trong [2, 10^4]"),
        (qs([rand_range(2, M) for _ in range(1000)]), False, "Vừa: 1000 truy vấn ngẫu nhiên trong [2, 10^7]"),
        (qs([rand_range(2, M) for _ in range(8000)]), False, "Lớn: 8000 truy vấn ngẫu nhiên"),
        (qs([(rnd.randint(2, M), M) for _ in range(8000)]), False, "Lớn: 8000 truy vấn [L, 10^7]"),
    ]


GENERATORS = {"maxsub-py": gen_maxsub, "pairs-py": gen_pairs, "primes-cpp": gen_primes}


# ---------------------------------------------------------------- tools.ts (driver + mock 1.1 của backend)

_TOOLS = None


def tools_bundle():
    """Bundle tools.ts một lần (esbuild trong node_modules của repo)."""
    global _TOOLS
    if _TOOLS is None:
        out = os.path.join(tempfile.mkdtemp(prefix="dataset-tools-"), "tools.mjs")
        r = subprocess.run(["npx", "esbuild", os.path.join(ROOT, "tools.ts"), "--bundle", "--platform=node",
                            "--format=esm", f"--outfile={out}", "--log-level=warning"],
                           cwd=REPO, capture_output=True, text=True)
        if r.returncode != 0:
            raise SystemExit(f"không bundle được tools.ts:\n{r.stderr}")
        _TOOLS = out
    return _TOOLS


def tool(req):
    r = subprocess.run(["node", tools_bundle()], input=json.dumps(req), capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f"tools.ts {req['cmd']} lỗi:\n{r.stderr}")
    return r.stdout


def lang(a):
    """Ngôn ngữ của đề trong bộ dữ liệu (mỗi đề chỉ một ngôn ngữ: languages = [lang])."""
    assert len(a["languages"]) == 1, f"{a['code']}: bộ dữ liệu cần đúng một ngôn ngữ / đề"
    return a["languages"][0]


def wrap(a, code):
    return json.loads(tool({"cmd": "wrap", "language": lang(a), "signature": a["signature"], "code": code}))


# ---------------------------------------------------------------- running code

def cxx():
    for c in ("clang++", "g++"):
        if shutil.which(c):
            return c
    raise SystemExit("cần clang++ hoặc g++")


STDCXX_HEADERS = ("algorithm bitset cassert climits cmath cstdint cstdio cstdlib cstring deque functional iomanip "
                  "iostream map numeric queue set sstream stack string unordered_map unordered_set utility "
                  "vector").split()


class Program:
    """Chương trình đã ghép driver: đọc mảng đối số JSON từ stdin, in giá trị trả về."""

    def __init__(self, a, student_code, workdir):
        w = wrap(a, student_code)
        self.compile_error = w["precheck"]
        self.ce_marker = w["ceMarker"]
        source = w["code"]
        if lang(a) == "python":
            path = os.path.join(workdir, "main.py")
            with open(path, "w") as f:
                f.write(source)
            self.cmd = [sys.executable, path]
        else:
            src = os.path.join(workdir, "main.cpp")
            with open(src, "w") as f:
                f.write(source)
            exe = os.path.join(workdir, "main")
            # clang/libc++ trên macOS không có <bits/stdc++.h> (chỉ GCC có) → tạo header thay thế.
            os.makedirs(os.path.join(workdir, "inc", "bits"), exist_ok=True)
            with open(os.path.join(workdir, "inc", "bits", "stdc++.h"), "w") as f:
                f.write("".join(f"#include <{h}>\n" for h in STDCXX_HEADERS))
            r = subprocess.run([cxx(), "-O2", "-std=c++17", "-I", os.path.join(workdir, "inc"), "-o", exe, src],
                               capture_output=True, text=True)
            if r.returncode != 0 and not self.compile_error:
                self.compile_error = r.stderr
            self.cmd = [exe]

    def run(self, stdin, timeout):
        t0 = time.time()
        try:
            r = subprocess.run(self.cmd, input=stdin, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            return "TLE", None, time.time() - t0, ""
        dt = time.time() - t0
        if self.ce_marker in r.stderr:  # driver báo lỗi kiểu CE (SyntaxError, sai tên/chữ ký hàm)
            return "CE", None, dt, r.stderr
        if r.returncode != 0:
            return "RE", r.stdout, dt, r.stderr
        return "OK", r.stdout, dt, r.stderr


def load(name):
    with open(os.path.join(ROOT, name, "assignment.json")) as f:
        return json.load(f)


def build(names):
    for name in names:
        a = load(name)
        n_params = len(a["signature"]["params"])
        with tempfile.TemporaryDirectory() as d:
            prog = Program(a, a["referenceSolution"], d)
            if prog.compile_error:
                raise SystemExit(f"{name}: reference không biên dịch được\n{prog.compile_error}")
            tests = []
            for args, sample, note in GENERATORS[name]():
                assert len(args) == n_params
                inp = dumps(args)
                st, out, dt, err = prog.run(inp, 60)
                if st != "OK":
                    raise SystemExit(f"{name}: reference {st} on test '{note}'\n{err[-2000:]}")
                expected = out.strip()
                # phải đã là canonical: normalizeTestCase không được đổi gì
                norm = json.loads(tool({"cmd": "normalize", "signature": a["signature"], "input": inp,
                                        "expectedOutput": expected}))
                if not norm.get("ok") or norm["input"] != inp or norm["expectedOutput"] != expected:
                    raise SystemExit(f"{name}: test '{note}' không canonical: {str(norm)[:300]}")
                tests.append({"input": inp, "expectedOutput": expected, "isSample": sample, "note": note})
                print(f"  {name} test {len(tests):2d} in {len(inp):>8} B  out {len(expected):>6} B  "
                      f"ref {dt * 1000:6.0f} ms  {note}")
        assert 1 <= len(tests) <= 32
        assert all(len(t["input"]) <= 1_000_000 and len(t["expectedOutput"]) <= 64_000 for t in tests)
        a["testCases"] = tests
        with open(os.path.join(ROOT, name, "assignment.json"), "w") as f:
            json.dump(a, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print(f"{name}: {len(tests)} test → assignment.json")


def similarity(a, items, sources):
    """Mock Nhóm 1.1 trên các bài nộp của một đề; trả về {file: (risk, sim, matched_file)}."""
    req = {
        "assignment_id": a["code"],
        "language": lang(a),
        # Code khung = templateFor(signature, language), giống backend gửi Nhóm 1.1.
        "template_code": tool({"cmd": "template", "language": lang(a), "signature": a["signature"]}),
        "submissions": [{"submission_id": it["file"], "student_id": it["label"], "source_code": sources[it["file"]]}
                        for it in items],
    }
    res = json.loads(tool({"cmd": "similarity", "request": req}))
    return {r["submission_id"]: (r["risk_level"], r["max_similarity"], r["matched_with_submission_id"]) for r in res}


def check(names, slack):
    bad = 0
    for name in names:
        a = load(name)
        with open(os.path.join(ROOT, name, "manifest.json")) as f:
            manifest = json.load(f)
        limit = a["timeLimitMs"] / 1000 * slack
        print(f"\n== {a['code']} ({lang(a)}, TL {a['timeLimitMs']} ms × slack {slack})")
        sources = {}
        for item in manifest["submissions"]:
            with open(os.path.join(ROOT, name, "submissions", item["file"])) as f:
                src = f.read()
            sources[item["file"]] = src
            with tempfile.TemporaryDirectory() as d:
                prog = Program(a, src, d)
                verdicts = []
                times = []
                for t in a["testCases"]:
                    if prog.compile_error:
                        verdicts.append("CE")
                        continue
                    st, out, dt, _ = prog.run(t["input"], limit)
                    times.append(dt)
                    if st == "OK":
                        st = "AC" if out.strip() == t["expectedOutput"] else "WA"
                    verdicts.append(st)
            overall = "CE" if "CE" in verdicts else next((v for v in verdicts if v != "AC"), "AC")
            passed = verdicts.count("AC")
            ok = overall == item["expectedVerdict"]
            bad += not ok
            item["_local"] = f"{overall} {passed}/{len(verdicts)}"
            print(f"  {'ok ' if ok else 'BAD'} {item['label']:8} {item['category']:12} {overall:3} "
                  f"{passed:2}/{len(verdicts)} (mong đợi {item['expectedVerdict']})  max {max(times or [0]) * 1000:5.0f} ms  "
                  f"{' '.join(verdicts)}")

        sims = similarity(a, manifest["submissions"], sources)
        sources_of_copies = {it["copyOf"] for it in manifest["submissions"] if it["copyOf"]}
        print("  -- trùng lặp (Mock Nhóm 1.1)")
        by_file = {it["file"]: it["label"] for it in manifest["submissions"]}
        for it in manifest["submissions"]:
            risk, sim, other = sims[it["file"]]
            should_high = it["category"] == "plagiarized" or it["file"] in sources_of_copies
            ok = (risk == "high") == should_high
            bad += not ok
            print(f"  {'ok ' if ok else 'BAD'} {it['label']:8} {it['category']:12} {risk:6} {sim:5}%  "
                  f"giống nhất {by_file.get(other, '-')}")
    print(f"\n{bad} mục lệch (verdict hoặc mức trùng lặp)")
    return bad


if __name__ == "__main__":
    names = ASSIGNMENTS
    if "--only" in sys.argv:
        names = [sys.argv[sys.argv.index("--only") + 1]]
    if "--check" in sys.argv:
        slack = 1.0
        if "--slack" in sys.argv:
            slack = float(sys.argv[sys.argv.index("--slack") + 1])
        sys.exit(1 if check(names, slack) else 0)
    build(names)
