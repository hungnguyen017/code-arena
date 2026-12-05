from collections import defaultdict


def count_pairs(nums: list[int], k: int) -> int:
    seen = defaultdict(int)  # seen[v] = số lần giá trị v đã xuất hiện ở bên trái
    total = 0
    for x in nums:
        total += seen[k - x]
        seen[x] += 1
    return total
