#include <bits/stdc++.h>
using namespace std;

int main() {
    ios_base::sync_with_stdio(0); cin.tie(0);
    int q; cin >> q;
    vector<int> L(q), R(q);
    int mx = 0;
    for (int i = 0; i < q; i++) { cin >> L[i] >> R[i]; mx = max(mx, R[i]); }

    // sang nguyen to den mx
    vector<char> isPrime(mx + 1, 1);
    for (int i = 2; (long long)i * i <= mx; i++)
        if (isPrime[i])
            for (int j = i * i; j <= mx; j += i) isPrime[j] = 0;

    // f[i] = so luong so nguyen to tu 1 den i
    vector<int> f(mx + 1, 0);
    for (int i = 1; i <= mx; i++) f[i] = f[i - 1] + isPrime[i];

    for (int i = 0; i < q; i++) cout << f[R[i]] - f[L[i] - 1] << "\n";
}
