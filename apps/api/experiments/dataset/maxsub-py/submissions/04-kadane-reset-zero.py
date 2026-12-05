def solve():
    n = int(input())
    a = list(map(int, input().split()))
    max_so_far = 0
    max_ending_here = 0
    for x in a:
        max_ending_here += x
        if max_ending_here < 0:
            max_ending_here = 0  # tổng âm thì bỏ, bắt đầu lại từ phần tử sau
        if max_ending_here > max_so_far:
            max_so_far = max_ending_here
    print(max_so_far)


solve()
