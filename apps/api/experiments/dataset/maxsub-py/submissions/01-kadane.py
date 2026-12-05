import sys


def max_subarray(a):
    """Thuật toán Kadane: O(n)."""
    best = a[0]
    cur = a[0]
    for x in a[1:]:
        # hoặc nối tiếp đoạn đang xét, hoặc bắt đầu đoạn mới tại x
        cur = max(x, cur + x)
        best = max(best, cur)
    return best


def main():
    data = sys.stdin.read().split()
    n = int(data[0])
    a = list(map(int, data[1:n + 1]))
    print(max_subarray(a))


if __name__ == "__main__":
    main()
