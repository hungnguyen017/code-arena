def max_subarray(nums: list[int]) -> int:
    """Thuật toán Kadane: O(n)."""
    best = nums[0]
    cur = nums[0]
    for x in nums[1:]:
        # hoặc nối tiếp đoạn đang xét, hoặc bắt đầu đoạn mới tại x
        cur = max(x, cur + x)
        best = max(best, cur)
    return best
