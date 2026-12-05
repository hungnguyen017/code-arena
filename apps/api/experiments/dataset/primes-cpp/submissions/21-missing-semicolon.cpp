#include <iostream>
#include <vector>
using namespace std;

vector<int> count_primes(const vector<int>& L, const vector<int>& R) {
    vector<bool> nt(10000001, true);
    nt[0] = nt[1] = false;
    for (int i = 2; i * i <= 10000000; i++)
        if (nt[i])
            for (int j = i * i; j <= 10000000; j += i)
                nt[j] = false
    vector<int> dem(10000001, 0);
    for (int i = 1; i <= 10000000; i++)
        dem[i] = dem[i - 1] + nt[i];
    vector<int> kq;
    for (int i = 0; i < L.size(); i++)
        kq.push_back(dem[R[i]] - dem[L[i] - 1]);
    return kq;
}
