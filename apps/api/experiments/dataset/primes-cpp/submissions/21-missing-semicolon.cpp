#include <iostream>
#include <vector>
using namespace std;

int main() {
    int q;
    cin >> q;
    vector<bool> nt(10000001, true);
    nt[0] = nt[1] = false;
    for (int i = 2; i * i <= 10000000; i++)
        if (nt[i])
            for (int j = i * i; j <= 10000000; j += i)
                nt[j] = false
    vector<int> dem(10000001, 0);
    for (int i = 1; i <= 10000000; i++)
        dem[i] = dem[i - 1] + nt[i];
    while (q--) {
        int l, r;
        cin >> l >> r;
        cout << dem[r] - dem[l - 1] << endl;
    }
}
