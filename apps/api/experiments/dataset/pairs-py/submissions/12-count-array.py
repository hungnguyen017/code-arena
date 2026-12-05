def solve():
    n, k = map(int, input().split())
    a = list(map(int, input().split()))
    # dung mang dem thay cho dict cho nhanh: cnt[v] = so lan v da gap
    max_val = max(a)
    cnt = [0] * (max_val + 1)
    ans = 0
    for x in a:
        y = k - x
        if 0 <= y <= max_val:
            ans += cnt[y]
        cnt[x] += 1
    print(ans)


solve()
