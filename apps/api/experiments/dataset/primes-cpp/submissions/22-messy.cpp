#include<bits/stdc++.h>
#define ll long long
#define FOR(i,a,b) for(int i=a;i<=b;i++)
using namespace std;
int a[10000001],b[10000001];
vector<int> count_primes(const vector<int>& L,const vector<int>& R){vector<int> c;int n=L.size();
FOR(i,2,10000000){if(a[i]==0){if((ll)i*i<=10000000){for(int j=i*i;j<=10000000;j+=i){if(a[j]==0){a[j]=1;}}}}}
FOR(i,1,10000000){if(i>=2){if(a[i]==0){b[i]=b[i-1]+1;}else{b[i]=b[i-1];}}else{b[i]=0;}}
FOR(i,0,n-1){c.push_back(b[R[i]]-b[L[i]-1]);}
return c;}
