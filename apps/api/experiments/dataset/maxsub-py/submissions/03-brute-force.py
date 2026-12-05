def max_subarray(nums: list[int]) -> int:
    n = len(nums)
    # thu tat ca cac doan con [i..j], cong don tong khi mo rong j
    ket_qua = nums[0]
    for i in range(n):
        tong = 0
        for j in range(i, n):
            tong += nums[j]
            if tong > ket_qua:
                ket_qua = tong
    return ket_qua
