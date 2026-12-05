from collections import Counter

def main():
    so_luong, tong = map(int, input().split())
    day = list(map(int, input().split()))
    dem = Counter(day)
    kq = 0
    for gia_tri, sl in dem.items():
        con_lai = tong - gia_tri
        if gia_tri < con_lai:
            kq += dem.get(con_lai, 0) * sl   # cap (gia_tri, con_lai)
        elif gia_tri == con_lai:
            kq += sl * (sl - 1) // 2         # to hop chap 2
    print(kq)

main()
