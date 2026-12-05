#include <vector>

// Sàng tuyến tính (Euler): mỗi hợp số bị đánh dấu đúng 1 lần bởi ước nguyên tố nhỏ nhất của nó
static const int N = 10000000;
static int lp[N + 1];           // lp[i] = ước nguyên tố nhỏ nhất của i (0 = chưa xét)
static int prefixCount[N + 1];  // prefixCount[i] = số số nguyên tố <= i

static void linearSieve() {
    std::vector<int> primes;
    primes.reserve(700000);
    for (int i = 2; i <= N; ++i) {
        if (lp[i] == 0) {
            lp[i] = i;
            primes.push_back(i);
        }
        for (int p : primes) {
            if (p > lp[i] || 1LL * i * p > N) break;
            lp[i * p] = p;
        }
    }
    for (int i = 1; i <= N; ++i)
        prefixCount[i] = prefixCount[i - 1] + (lp[i] == i ? 1 : 0);
}

std::vector<int> count_primes(const std::vector<int>& L, const std::vector<int>& R) {
    linearSieve();  // sàng cố định tới 10^7, không phụ thuộc truy vấn
    std::vector<int> ans;
    ans.reserve(L.size());
    for (size_t i = 0; i < L.size(); ++i)
        ans.push_back(prefixCount[R[i]] - prefixCount[L[i] - 1]);
    return ans;
}
