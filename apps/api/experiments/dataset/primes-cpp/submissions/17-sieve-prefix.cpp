#include <bits/stdc++.h>
using namespace std;

// Sàng Eratosthenes, trả về mảng đếm tích luỹ: cnt[i] = số số nguyên tố <= i
vector<int> buildPrefix(int limit) {
    vector<bool> composite(limit + 1, false);
    composite[0] = composite[1] = true;
    for (long long i = 2; i * i <= limit; i++) {
        if (!composite[i]) {
            for (long long j = i * i; j <= limit; j += i) composite[j] = true;
        }
    }
    vector<int> cnt(limit + 1, 0);
    for (int i = 1; i <= limit; i++) cnt[i] = cnt[i - 1] + (composite[i] ? 0 : 1);
    return cnt;
}

vector<int> count_primes(const vector<int>& L, const vector<int>& R) {
    int q = L.size();
    int maxR = 1;
    for (int i = 0; i < q; i++) maxR = max(maxR, R[i]);
    vector<int> cnt = buildPrefix(maxR);
    vector<int> result(q);
    for (int i = 0; i < q; i++) result[i] = cnt[R[i]] - cnt[L[i] - 1];
    return result;
}
