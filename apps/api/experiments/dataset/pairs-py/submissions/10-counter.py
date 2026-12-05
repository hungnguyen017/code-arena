from collections import Counter


def solve():
    n, k = map(int, input().split())
    a = list(map(int, input().split()))
    cnt = Counter(a)
    ans = 0
    for v, c in cnt.items():
        w = k - v
        if v < w:
            # mỗi cặp giá trị (v, w) chỉ tính một lần
            ans += c * cnt.get(w, 0)
        elif v == w:
            # chọn 2 trong c phần tử bằng nhau
            ans += c * (c - 1) // 2
    print(ans)


solve()
