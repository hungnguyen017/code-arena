n, k = map(int, input().split())
a = list(map(int, input().split()))

dem = 0
# xet moi cap i < j
for i in range(n - 1):
    for j in range(i + 1, n):
        if a[i] + a[j] == k:
            dem += 1
print(dem)
