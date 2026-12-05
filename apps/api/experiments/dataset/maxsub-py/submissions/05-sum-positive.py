# Bai: tong doan con lon nhat
# y tuong: muon tong lon nhat thi cong het cac so duong lai, bo so am
n = int(input())
arr = list(map(int, input().split()))
s = 0
for v in arr:
    if v > 0:
        s = s + v
print(s)
