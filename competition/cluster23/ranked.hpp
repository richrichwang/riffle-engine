#pragma once
#include "alignment.hpp"
#include "correction.hpp"

namespace cluster23 {
inline void rankExposure(const Visible& v,const Sample& f,const Match& match,int n,int* order) {
  int64_t value[3]{};
  for(int j=0;j<3;j++) {
    const Profile a(v,f,n,j);
    for(int i=0;i<ND;i++)value[j]+=int64_t(a.x[i])*correction[n-2][i];
    order[j]=combinations[match.perm][j];
  }
  // Highest estimated showdown share first, preserving the reference
  // six-permutation alignment when two exposure scores are tied.
  for(int i=1;i<3;i++)
    for(int j=i;j>0 && value[order[j]]>value[order[j-1]];j--)
      std::swap(order[j],order[j-1]);
}
// Same clusters, different action meanings. Retrain any policy using it.
inline int lookupRanked(const int* triple,const int* board,int n,int* order=nullptr) {
  if(n!=2 && n!=3) return lookup(triple,board,n,order);
  Visible v(triple,board,n);
  auto f=features(v,n);
  auto m=closest(f,codes(n),n);
  if(order){
    rankExposure(v,f,m,n,order);
    for(int j=0;j<3;j++)order[j]=v.original[order[j]];
  }
  return m.id;
}
} // namespace cluster23
