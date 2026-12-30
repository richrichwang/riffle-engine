#pragma once
// Include competition/equity.cpp first, either directly or via train22/game.hpp.
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <cstdlib>
#if defined(__SSE2__)
#include <emmintrin.h>
#endif

namespace cluster23 {
constexpr int CDF=16, OPTIONS=3;
struct Code { uint8_t v[CDF]; };
struct Sample { Code x[OPTIONS]; };
constexpr int combinations[6][3]={{0,1,2},{0,2,1},{1,0,2},{1,2,0},{2,0,1},{2,1,0}};
constexpr int count(int n) {return n<=3?256:128;}
inline int l1(const Code& a,const Code& b) {
#if defined(__SSE2__)
  __m128i x,y;
  std::memcpy(&x,&a,16); std::memcpy(&y,&b,16);
  auto q=_mm_sad_epu8(x,y);
  return _mm_cvtsi128_si32(q)+_mm_cvtsi128_si32(_mm_srli_si128(q,8));
#else
  int d=0;
  for(int i=0;i<CDF;i++) d+=std::abs(int(a.v[i])-int(b.v[i]));
  return d;
#endif
}
inline int sq(int z) {return z*z;}
inline int distance(const Sample& f,const Code* c,int n,int& perm) {
  perm=0;
  if(n<=3){
    // Each entry is squared W1 in fixed-point CDF units.
    int d[3][3];
    for(int i=0;i<3;i++)
      for(int j=0;j<3;j++) d[i][j]=sq(l1(f.x[j],c[i]));
    int best=INT32_MAX;
    for(int k=0;k<6;k++) {
      auto& p=combinations[k];
      int cost=d[0][p[0]]+d[1][p[1]]+d[2][p[2]];
      if(cost<best){best=cost;perm=k;}
    }
    return best;
  }
  if(n<6)return sq(l1(f.x[0],c[0]));
  int d=0;
  for(int i=0;i<8;i++)d+=sq(int(f.x[0].v[i])-int(c[0].v[i]));
  return d;
}
struct Match {int id=0,perm=0,cost=INT32_MAX;};
inline Match closest(const Sample& f,const Code* table,int n) {
  Match best;
  for(int i=0;i<count(n);i++) {
    int p;
    int cost=distance(f,table+i*(n<=3?3:1),n,p);
    if(cost<best.cost) best={i,p,cost};
  }
  return best;
}

// Canonicalize all suit relabelings. Cards in the same group can move
// together, but role labels of the two exposed cards stay distinct.
struct Visible {
  int hand[3],board[6],original[3]{0,1,2};
  uint64_t used=0;
  int equivalent[4]{};
  Visible(const int* h,const int* b,int n) {
    uint64_t label[4]{};
    for(int i=0;i<3;i++) label[h[i]&3]|=1ULL<<(h[i]>>2);
    for(int i=0;i<n;i++) {
      int shift=i<2?13:i==2?26:i==3?39:52+(i-4)*4;
      if(i<4)label[b[i]&3]|=1ULL<<(shift+(b[i]>>2));
      else label[b[i]&3]|=uint64_t(1+(b[i]>>2))<<shift;
    }
    int mapping[4]{};
    for(int i=0;i<4;i++)
      for(int j=0;j<4;j++)
        mapping[i]+=label[i]>label[j] || (label[i]==label[j] && i>j);
    for(int i=0;i<4;i++)for(int j=0;j<4;j++)
      if(label[i]==label[j])equivalent[mapping[i]]|=1<<mapping[j];
    auto remap=[&](int c){
      int v=(c&~3)|mapping[c&3];
      used|=1ULL<<v;
      return v;
    };
    for(int i=0;i<n;i++)board[i]=remap(b[i]);
    for(int i=0;i<3;i++)hand[i]=remap(h[i]);
    for(int i=1;i<3;i++)
      for(int j=i;j && hand[j]<hand[j-1];j--){
        std::swap(hand[j],hand[j-1]);std::swap(original[j],original[j-1]);
      }
  }
};
inline uint64_t avalanche(uint64_t x) {
  x=(x^(x>>30))*0xbf58476d1ce4e5b9ULL;
  x=(x^(x>>27))*0x94d049bb133111ebULL;
  return (x^(x>>31))|1;
}
inline int category(int a,int b) {
  // Eight disjoint opponent types. High = at least one broadway rank.
  int x=a>>2,y=b>>2;
  if(x==y) return x>=7?0:1; // pairs of nines or better, then smaller pairs
  int type=((a&3)==(b&3))?2:5;
  if(std::max(x,y)>=8) return type;
  return type+1+(std::abs(x-y)>2);
}
inline int points(int hero,int villain){return (hero>villain)+(hero>=villain);}
inline uint8_t scaled(int value,int total) {
  return uint8_t((255*value+total/2)/total);
}
inline void river(Sample& out,const Visible& v,const Cards& board,const Cards& hero) {
  int score[8]{},counts[8]{};
  const int r=hero.rank();
  auto live=(~v.used)&((1ULL<<52)-1);
  for(;live;live&=live-1) {
    const int a=__builtin_ctzll(live);
    Cards first=board;
    first.add(a);
    for(auto rest=live&(live-1);rest;rest&=rest-1) {
      const int b=__builtin_ctzll(rest);
      Cards both=first;
      both.add(b);
      int k=category(a,b);
      score[k]+=points(r,both.rank());
      counts[k]+=2;
    }
  }
  // The remaining 44 cards always admit every one of the eight classes.
  for(int i=0;i<8;i++)
    out.x[0].v[i]=counts[i]?scaled(score[i],counts[i]):128;
}

// All discard alternatives share the same legal runout and opponent draws.
// Sharing a private card leaves hero's terminal rank unchanged while
// changing what the opponent can make with the public board.
template<int TRIALS=24,int REPS=8>
inline Sample features(const Visible& v,int n,uint64_t salt=0) {
  Sample out{};
  Cards board;
  for(int j=0;j<n;j++)board.add(v.board[j]);
  Cards hero=board;
  for(int j=0;j<3;j++)hero.add(v.hand[j]);
  if(n==6) {river(out,v,board,hero);return out;}
  const bool discard=n<=3;
  const int width=discard?3:1;
  int hist[3][CDF+1]{};
  Random stream{avalanche(v.used+0x9e3779b97f4a7c15ULL+salt)};
  // On the turn every live river is evaluated once per sweep.
  const int rounds=n==5?45*((TRIALS+44)/45):TRIALS;
  uint64_t rest=0;
  for(int roll=0;roll<rounds;roll++) {
    uint64_t used=v.used;
    Cards pub=board, mine=hero;
    if(n==5) {
      if(!rest) rest=(~used)&((1ULL<<52)-1);
      int c=__builtin_ctzll(rest);
      rest&=rest-1;
      used|=1ULL<<c;
      pub.add(c); mine.add(c);
    } else {
      // A first discarder integrates an unknown public reply by a uniform
      // hidden card. Its own choice adds one more card to the board.
      for(int j=n+discard;j<6;j++) {
        int c=stream.draw(used); pub.add(c); mine.add(c);
      }
    }
    const int rank=mine.rank();
    int sums[3]{};
    for(int draw=0;draw<REPS;draw++) {
      uint64_t taken=used;
      Cards base=pub;
      base.add(stream.draw(taken));
      base.add(stream.draw(taken));
      for(int j=0;j<width;j++) {
        Cards villain=base;
        if(discard)villain.add(v.hand[j]);
        sums[j]+=points(rank,villain.rank());
      }
    }
    for(int j=0;j<width;j++) hist[j][(sums[j]*CDF+REPS)/(2*REPS)]++;
  }
  for(int j=0;j<width;j++) {
    int seen=0;
    // Pool symmetric options whose suits have identical public/private
    // signatures. A finite rollout must not distinguish interchangeable cards.
    const int equiv=v.equivalent[v.hand[j]&3];
    for(int bin=0;bin<CDF;bin++) {
      int total=0;
      for(int k=0;k<width;k++)
        if(j==k || ((v.hand[j]>>2)==(v.hand[k]>>2) && (equiv&(1<<(v.hand[k]&3))))) {
          seen+=hist[k][bin];total+=rounds;
        }
      out.x[j].v[bin]=scaled(seen,total);
    }
  }
  return out;
}
} // namespace cluster23
