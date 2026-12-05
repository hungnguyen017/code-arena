def max_subarray(nums: list[int]) -> int:
    max_so_far = 0
    max_ending_here = 0
    for x in nums:
        max_ending_here += x
        if max_ending_here < 0:
            max_ending_here = 0  # tổng âm thì bỏ, bắt đầu lại từ phần tử sau
        if max_ending_here > max_so_far:
            max_so_far = max_ending_here
    return max_so_far
