def count_pairs(nums: list[int], k: int) -> int:
    n = len(nums)
    dem = 0
    # xet moi cap i < j
    for i in range(n - 1):
        for j in range(i + 1, n):
            if nums[i] + nums[j] == k:
                dem += 1
    return dem
