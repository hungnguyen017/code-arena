import sys
from collections import defaultdict


def count_pairs(a, k):
    seen = defaultdict(int)  # seen[v] = số lần giá trị v đã xuất hiện ở bên trái
    total = 0
    for x in a:
        total += seen[k - x]
        seen[x] += 1
    return total


def main():
    data = sys.stdin.buffer.read().split()
    n, k = int(data[0]), int(data[1])
    a = list(map(int, data[2:2 + n]))
    print(count_pairs(a, k))


main()
