#include "../train22/game.hpp"
#include "ranked.hpp"
#include <algorithm>
#include <cassert>
#include <cstdio>
#ifdef NDEBUG
#error Test requires assertions
#endif
namespace c=cluster23;

static void verifyRiver(const int* h,const int* b,const c::Sample& f) {
  Cards board;
  uint64_t blocked=0;
  for(int i=0;i<6;i++){board.add(b[i]);blocked|=1ULL<<b[i];}
  auto hero=board;
  for(int i=0;i<3;i++) {
    auto id=1ULL<<h[i];
    if(!(blocked&id))hero.add(h[i]);
    blocked|=id;
  }
  int hands=0,den[8]{},share[8]{};
  int us=hero.rank();
  for(int i=0;i<52;i++)for(int j=0;j<i;j++) {
    if(blocked&((1ULL<<i)|(1ULL<<j)))continue;
    Cards other=board;other.add(i);other.add(j);
    int them=other.rank(),id=c::category(i,j);
    assert(c::category(j,i)==id && 0<=id && id<8);
    den[id]+=2;
    share[id]+=us>them?2:us==them?1:0;
    hands++;
  }
  assert(hands==946);
  for(int i=0;i<8;i++){
    assert(den[i]>0);
    assert(c::scaled(share[i],den[i])==f.x[0].v[i]);
  }
}
static void assignmentAudit(const c::Sample& f,int n, c::Match best) {
  // Independent scalar loop over every possible action correspondence.
  int minimum=INT32_MAX,win=-1,match=-1;
  for(int id=0;id<256;id++)for(int p=0;p<6;p++) {
    int d=0;
    for(int j=0;j<3;j++) {
      auto& x=f.x[c::combinations[p][j]];
      auto& y=c::codes(n)[3*id+j];
      int sum=0;
      for(int k=0;k<16;k++)sum+=std::abs(int(x.v[k])-int(y.v[k]));
      d+=sum*sum;
    }
    if(d<minimum){minimum=d;win=id;match=p;}
  }
  assert(minimum==best.cost && win==best.id && match==best.perm);
}
int main(){
  Random rng{20261229};
  long reorder=0,relabeled=0,unique=0,ambiguous=0,checked=0,brute=0;
  assert(c::lookup(nullptr,nullptr,1)==-1 && c::lookup(nullptr,nullptr,7)==-1);
  for(int n=2;n<=6;n++){
    for(int i=0;i<1024;i++) {
      int h[3],b[6];
      uint64_t used=0;
      for(int& x:h)x=rng.draw(used);
      for(int& x:b)x=rng.draw(used);
      if(n>=4)b[2+(i&1)]=h[2];
      int order[3]{};
      auto id=c::lookup(h,b,n,order);
      int rankOrder[3]{};
      assert(c::lookupRanked(h,b,n,rankOrder)==id);
      c::Visible v(h,b,n);
      assert(__builtin_popcountll(v.used)==n+3-(n>=4));
      auto f=c::features(v,n);
      auto m=c::closest(f,c::codes(n),n);
      assert(id==m.id && id>=0 && id<c::count(n));
      if(n==6) {
        verifyRiver(h,b,f);
        checked+=946;
      } else {
        for(int j=0;j<(n<=3?3:1);j++)
          assert(std::is_sorted(f.x[j].v,f.x[j].v+16));
      }
      if(n<=3) {
        assert((1<<order[0]|1<<order[1]|1<<order[2])==7);
        if(i<128){assignmentAudit(f,n,m);brute++;}
      }
      // Future or undealt cards cannot change a current decision.
      for(int j=n;j<6;j++)b[j]=-9999;
      for(auto& p:c::combinations) {
        int hand[3]={h[p[0]],h[p[1]],h[p[2]]},other[3]{};
        auto result=c::lookup(hand,b,n,other);
        assert(result==id);
        if(n<=3) {
          int ranked[3]{};
          assert(c::lookupRanked(hand,b,n,ranked)==id);
          assert((1<<ranked[0]|1<<ranked[1]|1<<ranked[2])==7);
          for(int j=0;j<3;j++) assert(h[rankOrder[j]]==hand[ranked[j]]);
        }
        if(n<=3)for(int j=0;j<3;j++)assert(h[order[j]]==hand[other[j]]);
        reorder++;
      }
      if(i<256) {
        int suits[4]={0,1,2,3};
        do {
          auto rename=[&](int card){return (card&~3)+suits[card&3];};
          int hand[3],board[6],other[3]{};
          for(int j=0;j<n;j++)board[j]=rename(b[j]);
          for(int j=0;j<3;j++)hand[j]=rename(h[j]);
          std::swap(board[0],board[1]);
          assert(id==c::lookup(hand,board,n,other));
          if(n<=3) {
            int ranked[3]{};
            assert(id==c::lookupRanked(hand,board,n,ranked));
            for(int j=0;j<3;j++)if(ranked[j]!=rankOrder[j]){
              int a=int(std::find(v.original,v.original+3,ranked[j])-v.original);
              int b0=int(std::find(v.original,v.original+3,rankOrder[j])-v.original);
              assert((v.hand[a]>>2)==(v.hand[b0]>>2));
              assert(v.equivalent[v.hand[a]&3]&(1<<(v.hand[b0]&3)));
            }
          }
          auto g=c::features(c::Visible(hand,board,n),n);
          assert(std::memcmp(&f,&g,sizeof(f))==0);
          if(n<=3)for(int j=0;j<3;j++) {
            if(order[j]==other[j])unique++;
            else {
              // Exchanging perfectly symmetric suits has no unique physical map.
              int a=int(std::find(v.original,v.original+3,order[j])-v.original);
              int b0=int(std::find(v.original,v.original+3,other[j])-v.original);
              assert(a<3 && b0<3 && (v.hand[a]>>2)==(v.hand[b0]>>2));
              assert(v.equivalent[v.hand[a]&3]&(1<<(v.hand[b0]&3)));
              assert(c::l1(f.x[a],f.x[b0])==0);
              ambiguous++;
            }
          }
          relabeled++;
        } while(std::next_permutation(suits,suits+4));
      }
    }
  }
  std::printf("reorders %ld, suit checks %ld, exact card mappings %ld, symmetric ties %ld, river pairs %ld, exhaustive alignments %ld\n",reorder,relabeled,unique,ambiguous,checked,brute);
}
