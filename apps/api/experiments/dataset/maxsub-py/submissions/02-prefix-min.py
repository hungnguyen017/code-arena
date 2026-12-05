def solve():
    n = int(input())
    a = list(map(int, input().split()))
    # tong doan [l..r] = pre[r] - pre[l-1]
    # => voi moi r, lay pre[r] tru di tien to nho nhat dung truoc no
    prefix = 0
    min_prefix = 0
    ans = None
    for i in range(n):
        prefix += a[i]
        cand = prefix - min_prefix
        if ans is None or cand > ans:
            ans = cand
        if prefix < min_prefix:
            min_prefix = prefix
    print(ans)


solve()
