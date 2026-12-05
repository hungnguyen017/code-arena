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

int main()
{
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int soTruyVan;
    cin >> soTruyVan;
    vector<pair<int, int>> truyVan(soTruyVan);
    int lonNhat = 1;
    for (auto &tv : truyVan)
    {
        cin >> tv.first >> tv.second;
        lonNhat = max(lonNhat, tv.second);
    }
    vector<int> dem = sangNguyenTo(lonNhat);
    for (auto &tv : truyVan)
        cout << dem[tv.second] - dem[tv.first - 1] << '\n';
    return 0;
}
