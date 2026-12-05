from collections import Counter

def count_pairs(nums: list[int], k: int) -> int:
    dem = Counter(nums)
    kq = 0
    for gia_tri, sl in dem.items():
        con_lai = k - gia_tri
        if gia_tri < con_lai:
            kq += dem.get(con_lai, 0) * sl   # cap (gia_tri, con_lai)
        elif gia_tri == con_lai:
            kq += sl * (sl - 1) // 2         # to hop chap 2
    return kq
