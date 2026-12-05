# Bai: tong doan con lon nhat
# y tuong: muon tong lon nhat thi cong het cac so duong lai, bo so am
def max_subarray(nums: list[int]) -> int:
    s = 0
    for v in nums:
        if v > 0:
            s = s + v
    return s
