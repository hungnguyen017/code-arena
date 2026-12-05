# Bài tập: tổng đoạn con lớn nhất
def max_subarray(nums: list[int]) -> int:
    """Duyệt một lần, O(n)."""
    ket_qua = nums[0]
    hien_tai = nums[0]
    for so in nums[1:]:
        hien_tai = max(hien_tai + so, so)   # cập nhật đoạn đang xét
        ket_qua = max(ket_qua, hien_tai)
    return ket_qua
