import sys
L=sys.stdin.read().split()
N=int(L[0]);K=int(L[1]);A=L[2:2+N];D={};R=0  # D luu so lan xuat hien, R la ket qua, A la mang input chua doi sang so nguyen
for t in range(N):
    x=int(A[t])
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
print(R)
