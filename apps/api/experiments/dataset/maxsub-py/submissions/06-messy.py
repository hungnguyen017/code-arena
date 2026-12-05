import sys
d=sys.stdin.read().split();n=int(d[0]);a=[int(x) for x in d[1:n+1]];m=a[0];c=0;i=0  # m la max, c la tong hien tai, i chay tu 0 den n-1, doc het input mot lan cho nhanh
while i<n:
    x=a[i]
    if c>0:
        if c+x>x:
            c=c+x
        else:
            c=x
    else:
        c=x
    if c>m:
        if c!=m:
            m=c
    i=i+1
print(m)
