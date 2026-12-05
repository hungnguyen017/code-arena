n = int(input())
a = list(map(int, input().split()))

# thu tat ca cac doan con [i..j], cong don tong khi mo rong j
ket_qua = a[0]
for i in range(n):
    tong = 0
    for j in range(i, n):
        tong += a[j]
        if tong > ket_qua:
            ket_qua = tong

print(ket_qua)
