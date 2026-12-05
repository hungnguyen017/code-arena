#include<bits/stdc++.h>
#define ll long long
#define FOR(i,a,b) for(int i=a;i<=b;i++)
using namespace std;
int a[10000001],b[10000001];
int main(){int n,x,y;scanf("%d",&n);
FOR(i,2,10000000){if(a[i]==0){if((ll)i*i<=10000000){for(int j=i*i;j<=10000000;j+=i){if(a[j]==0){a[j]=1;}}}}}
FOR(i,1,10000000){if(i>=2){if(a[i]==0){b[i]=b[i-1]+1;}else{b[i]=b[i-1];}}else{b[i]=0;}}
while(n--){scanf("%d%d",&x,&y);printf("%d\n",b[y]-b[x-1]);}
return 0;}
