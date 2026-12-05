#include <bits/stdc++.h>
using namespace std;

vector<int> count_primes(const vector<int>& L, const vector<int>& R) {
    int q = L.size();
    int mx = 0;
    for (int i = 0; i < q; i++) mx = max(mx, R[i]);

    // sang nguyen to den mx
    vector<char> isPrime(mx + 1, 1);
    for (int i = 2; (long long)i * i <= mx; i++)
        if (isPrime[i])
            for (int j = i * i; j <= mx; j += i) isPrime[j] = 0;

    // f[i] = so luong so nguyen to tu 1 den i
    vector<int> f(mx + 1, 0);
    for (int i = 1; i <= mx; i++) f[i] = f[i - 1] + isPrime[i];

    vector<int> res(q);
    for (int i = 0; i < q; i++) res[i] = f[R[i]] - f[L[i] - 1];
    return res;
}
