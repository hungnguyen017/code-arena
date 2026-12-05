#!/usr/bin/env python3
"""
Sinh test case (tất định) cho bộ dữ liệu thực nghiệm và kiểm tra cục bộ các bài nộp.

    python3 apps/api/experiments/dataset/build.py            # sinh lại testCases trong mọi assignment.json
    python3 apps/api/experiments/dataset/build.py --check    # chạy mọi bài nộp với test, so với expectedVerdict

- Input sinh bằng random.Random(seed cố định) → chạy lại cho kết quả y hệt.
- Expected output = output của referenceSolution (Python: python3; C++: clang++/g++ -O2).
- --check chỉ là kiểm tra nhanh trên máy (thời gian đo cục bộ, nhân hệ số --slack); kết quả
  chính thức là verdict của sandbox sau khi seed.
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
ASSIGNMENTS = ["maxsub-py", "pairs-py", "primes-cpp"]


# ---------------------------------------------------------------- generators

def gen_maxsub():
    rnd = random.Random(20261201)

    def arr(a):
        return f"{len(a)}\n{' '.join(map(str, a))}\n"

    return [
        (arr([-2, 1, -3, 4, -1, 2, 1, -5, 4]), True, "Mẫu 1"),
        (arr([5, -2, 3, -10, 4]), True, "Mẫu 2"),
        (arr([-8, -3, -6, -2, -5, -4]), False, "Biên: toàn số âm"),
        (arr([10 ** 9]), False, "Biên: n = 1, số dương lớn nhất"),
        (arr([-5]), False, "Biên: n = 1, số âm"),
        (arr([0, -1, 0, -2, 0]), False, "Biên: đáp án bằng 0 (chỉ có 0 và số âm)"),
        (arr([rnd.choice([-1, 1]) * rnd.randint(9 * 10 ** 8, 10 ** 9) for _ in range(1000)]), False,
         "Giá trị lớn |a_i| ~ 10^9, n = 1000 (tổng vượt 32-bit)"),
        (arr([rnd.randint(-10 ** 4, 10 ** 4) for _ in range(20000)]), False, "Vừa: n = 20 000 ngẫu nhiên"),
        (arr([rnd.randint(-10 ** 4, 10 ** 4) for _ in range(100000)]), False, "Lớn: n = 100 000 ngẫu nhiên"),
        (arr([-rnd.randint(1, 10 ** 4) for _ in range(100000)]), False, "Lớn + biên: n = 100 000 toàn số âm"),
    ]


def gen_pairs():
    rnd = random.Random(20261202)

    def case(k, a):
        return f"{len(a)} {k}\n{' '.join(map(str, a))}\n"

    big = [rnd.randint(1, 10 ** 9) for _ in range(1000)]
    big = big + [-x for x in rnd.sample(big, 1000)]
    rnd.shuffle(big)
    return [
        (case(8, [1, 5, 7, 3, 5, 3]), True, "Mẫu 1"),
        (case(2, [1, 1, 1, 1]), True, "Mẫu 2: các phần tử trùng nhau"),
        (case(10, [5]), False, "Biên: n = 1"),
        (case(-4, [-1, -3, -2, -2, 0, -4]), False, "Biên: số âm và K âm"),
        (case(14, [7] * 1000), False, "Biên: 1000 phần tử bằng nhau, a_i = K/2"),
        (case(1, [2, 4, 6, 8, 10, 12, 14]), False, "Không có cặp nào"),
        (case(0, big), False, "Giá trị lớn |a_i| ≤ 10^9, K = 0"),
        (case(rnd.randint(-500, 500), [rnd.randint(-1000, 1000) for _ in range(20000)]), False,
         "Vừa: n = 20 000 ngẫu nhiên"),
        (case(rnd.randint(-1000, 1000), [rnd.randint(-10 ** 5, 10 ** 5) for _ in range(100000)]), False,
         "Lớn: n = 100 000 ngẫu nhiên"),
        (case(6, [rnd.randint(1, 5) for _ in range(100000)]), False,
         "Lớn: n = 100 000, a_i ∈ [1, 5] (đáp án ~10^9)"),
    ]


def gen_primes():
    rnd = random.Random(20261203)
    M = 10 ** 7

    def qs(pairs):
        return f"{len(pairs)}\n" + "".join(f"{l} {r}\n" for l, r in pairs)

    def rand_range(lo, hi, maxlen=None):
        a, b = rnd.randint(lo, hi), rnd.randint(lo, hi)
        l, r = min(a, b), max(a, b)
        if maxlen is not None:
            r = min(r, l + maxlen)
        return (l, r)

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


# ---------------------------------------------------------------- running code

def cxx():
    for c in ("clang++", "g++"):
        if shutil.which(c):
            return c
    raise SystemExit("cần clang++ hoặc g++")


STDCXX_HEADERS = ("algorithm bitset cassert climits cmath cstdio cstdlib cstring deque functional iomanip iostream "
                  "map numeric queue set sstream stack string unordered_map unordered_set utility vector").split()


class Program:
    def __init__(self, language, source, workdir):
        self.language = language
        self.compile_error = None
        if language == "python":
            self.path = os.path.join(workdir, "main.py")
            with open(self.path, "w") as f:
                f.write(source)
            self.cmd = [sys.executable, self.path]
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
            if r.returncode != 0:
                self.compile_error = r.stderr
            self.cmd = [exe]

    def run(self, stdin, timeout):
        t0 = time.time()
        try:
            r = subprocess.run(self.cmd, input=stdin, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            return "TLE", None, time.time() - t0
        dt = time.time() - t0
        if r.returncode != 0:
            return "RE", r.stdout, dt
        return "OK", r.stdout, dt


def norm(s):
    return "\n".join(line.rstrip() for line in s.strip().splitlines())


def load(name):
    with open(os.path.join(ROOT, name, "assignment.json")) as f:
        return json.load(f)


def build():
    for name in ASSIGNMENTS:
        a = load(name)
        with tempfile.TemporaryDirectory() as d:
            prog = Program(a["language"], a["referenceSolution"], d)
            if prog.compile_error:
                raise SystemExit(f"{name}: reference không biên dịch được\n{prog.compile_error}")
            tests = []
            for inp, sample, note in GENERATORS[name]():
                st, out, dt = prog.run(inp, 60)
                if st != "OK":
                    raise SystemExit(f"{name}: reference {st} on test '{note}'")
                tests.append({"input": inp, "expectedOutput": out.strip() + "\n", "isSample": sample, "note": note})
                print(f"  {name} test {len(tests):2d} {len(inp):>8} B  ref {dt * 1000:6.0f} ms  {note}")
        assert 1 <= len(tests) <= 32 and all(len(t["input"]) <= 1_000_000 and len(t["expectedOutput"]) <= 64_000 for t in tests)
        a["testCases"] = tests
        with open(os.path.join(ROOT, name, "assignment.json"), "w") as f:
            json.dump(a, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print(f"{name}: {len(tests)} test → assignment.json")


def check(slack):
    bad = 0
    for name in ASSIGNMENTS:
        a = load(name)
        with open(os.path.join(ROOT, name, "manifest.json")) as f:
            manifest = json.load(f)
        limit = a["timeLimitMs"] / 1000 * slack
        print(f"\n== {a['code']} ({a['language']}, TL {a['timeLimitMs']} ms × slack {slack})")
        for item in manifest["submissions"]:
            with open(os.path.join(ROOT, name, "submissions", item["file"])) as f:
                src = f.read()
            with tempfile.TemporaryDirectory() as d:
                prog = Program(a["language"], src, d)
                verdicts = []
                times = []
                for t in a["testCases"]:
                    if prog.compile_error:
                        verdicts.append("CE")
                        continue
                    st, out, dt = prog.run(t["input"], limit)
                    times.append(dt)
                    if st == "OK":
                        st = "AC" if norm(out) == norm(t["expectedOutput"]) else "WA"
                    verdicts.append(st)
            overall = "CE" if "CE" in verdicts else next((v for v in verdicts if v != "AC"), "AC")
            passed = verdicts.count("AC")
            ok = overall == item["expectedVerdict"]
            bad += not ok
            print(f"  {'ok ' if ok else 'BAD'} {item['label']:8} {item['category']:12} {overall:3} "
                  f"{passed:2}/{len(verdicts)} (mong đợi {item['expectedVerdict']})  max {max(times or [0]) * 1000:5.0f} ms  "
                  f"{' '.join(verdicts)}")
    print(f"\n{bad} bài lệch so với expectedVerdict")
    return bad


if __name__ == "__main__":
    if "--check" in sys.argv:
        slack = 1.0
        if "--slack" in sys.argv:
            slack = float(sys.argv[sys.argv.index("--slack") + 1])
        sys.exit(1 if check(slack) else 0)
    build()
