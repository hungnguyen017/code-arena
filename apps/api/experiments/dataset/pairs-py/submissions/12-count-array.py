def count_pairs(nums: list[int], k: int) -> int:
    # dung mang dem thay cho dict cho nhanh: cnt[v] = so lan v da gap
    max_val = max(nums)
    cnt = [0] * (max_val + 1)
    ans = 0
    for x in nums:
        y = k - x
        if 0 <= y <= max_val:
            ans += cnt[y]
        cnt[x] += 1
    return ans
