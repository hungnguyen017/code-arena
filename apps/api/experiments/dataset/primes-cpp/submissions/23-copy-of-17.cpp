#include <bits/stdc++.h>
using namespace std;

/* Bài: đếm số nguyên tố trong đoạn [L, R] */
vector<int> sangNguyenTo(int n)
{
    vector<bool> khongNguyenTo(n + 1, false);
    khongNguyenTo[0] = khongNguyenTo[1] = true;
    for (long long p = 2; p * p <= n; p++)
    {
        if (!khongNguyenTo[p])
        {
            for (long long k = p * p; k <= n; k += p)
                khongNguyenTo[k] = true;   // bội của p
        }
    }
    vector<int> dem(n + 1, 0);
    for (int i = 1; i <= n; i++)
    {
        dem[i] = dem[i - 1];
        if (!khongNguyenTo[i]) dem[i]++;
    }
    return dem;
}

vector<int> count_primes(const vector<int>& L, const vector<int>& R)
{
    int soTruyVan = L.size();
    int lonNhat = 1;
    for (int i = 0; i < soTruyVan; i++)
        lonNhat = max(lonNhat, R[i]);
    vector<int> dem = sangNguyenTo(lonNhat);
    vector<int> ketQua(soTruyVan);
    for (int i = 0; i < soTruyVan; i++)
        ketQua[i] = dem[R[i]] - dem[L[i] - 1];
    return ketQua;
}
