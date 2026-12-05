#include <iostream>
#include <cmath>
using namespace std;

bool laSoNguyenTo(int n) {
    if (n < 2) return false;
    for (int i = 2; i <= sqrt(n); i++)
        if (n % i == 0) return false;
    return true;
}

int main() {
    int q;
    cin >> q;
    while (q--) {
        int l, r;
        cin >> l >> r;
        int dem = 0;
        // kiem tra tung so trong doan
        for (int x = l; x <= r; x++)
            if (laSoNguyenTo(x)) dem++;
        cout << dem << endl;
    }
    return 0;
}
