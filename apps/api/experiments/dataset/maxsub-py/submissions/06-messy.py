def max_subarray(nums):
    a=nums;n=len(a);m=a[0];c=0;i=0  # m la max, c la tong hien tai, i chay tu 0 den n-1, a la nums viet tat cho ngan, n la do dai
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
    return m
