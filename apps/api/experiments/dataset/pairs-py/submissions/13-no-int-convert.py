n, k = input().split()
a = input().split()

count = 0
d = {}
for x in a:
    # neu da gap k - x thi cong so lan gap
    if k - x in d:
        count += d[k - x]
    d[x] = d.get(x, 0) + 1
print(count)
