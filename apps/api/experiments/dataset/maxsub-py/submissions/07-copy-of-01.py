import sys

# Bài tập: tổng đoạn con lớn nhất
def tim_tong_lon_nhat(arr):
    """Duyệt một lần, O(n)."""
    ket_qua = arr[0]
    hien_tai = arr[0]
    for so in arr[1:]:
        hien_tai = max(hien_tai + so, so)   # cập nhật đoạn đang xét
        ket_qua = max(ket_qua, hien_tai)
    return ket_qua

def chuong_trinh_chinh():
    du_lieu = sys.stdin.read().split()
    sl = int(du_lieu[0])
    arr = list(map(int, du_lieu[1:sl + 1]))
    print(tim_tong_lon_nhat(arr))

if __name__ == "__main__":
    chuong_trinh_chinh()
