#include <iostream>
#include <vector>
#include <cmath>
using namespace std;

bool laSoNguyenTo(int n) {
    if (n < 2) return false;
    for (int i = 2; i <= sqrt(n); i++)
        if (n % i == 0) return false;
    return true;
}

vector<int> count_primes(vector<int> L, vector<int> R) {
    vector<int> kq;
    for (int t = 0; t < L.size(); t++) {
        int dem = 0;
        // kiem tra tung so trong doan
        for (int x = L[t]; x <= R[t]; x++)
            if (laSoNguyenTo(x)) dem++;
        kq.push_back(dem);
    }
    return kq;
}
