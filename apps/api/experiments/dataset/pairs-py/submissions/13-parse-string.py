def count_pairs(nums: list[int], k: int) -> int:
    # doc day so tu input roi dem bang dict
    a = list(map(int, nums.split()))
    k = int(k)
    count = 0
    d = {}
    for x in a:
        # neu da gap k - x thi cong so lan gap
        if k - x in d:
            count += d[k - x]
        d[x] = d.get(x, 0) + 1
    return count
