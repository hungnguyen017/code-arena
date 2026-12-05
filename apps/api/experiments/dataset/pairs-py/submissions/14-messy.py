def count_pairs(nums,k):
    N=len(nums);K=k;A=nums;D={};R=0  # D luu so lan xuat hien, R la ket qua, A la mang nums, N la so phan tu, K la tong can tim
    for t in range(N):
        x=A[t]
        if (K-x) in D:
            if D[K-x]>0:
                R=R+D[K-x]
                if x in D:
                    D[x]=D[x]+1
                else:
                    D[x]=1
            else:
                pass
        else:
            if x in D:
                D[x]=D[x]+1
            else:
                D[x]=1
    return R
