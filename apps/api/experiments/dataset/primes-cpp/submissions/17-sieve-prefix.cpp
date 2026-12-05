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

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    int q;
    cin >> q;
    vector<pair<int, int>> qs(q);
    int maxR = 1;
    for (auto &p : qs) {
        cin >> p.first >> p.second;
        maxR = max(maxR, p.second);
    }
    vector<int> cnt = buildPrefix(maxR);
    for (auto &p : qs) cout << cnt[p.second] - cnt[p.first - 1] << '\n';
    return 0;
}
