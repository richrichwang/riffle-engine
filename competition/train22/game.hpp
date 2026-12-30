#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
// Share identical best-five hand ranks with the match player.
#ifndef RIFFLE_HAVE_EQUITY
#include "../equity.cpp"
#endif

namespace toss {
using u64 = uint64_t;
constexpr int STACK = 400, MAX_STEPS = 18;
constexpr int PREF = 1755, POT = 5, DISC = 192, MADE = 96, KINDS = 8;
constexpr int TOSS0 = 2 * KINDS * PREF;
constexpr int POST0 = TOSS0 + 2 * POT * DISC;
constexpr int ROWS = POST0 + 3 * POT * 2 * KINDS * MADE;
constexpr unsigned VERSION = 2202;
struct Index {
  uint16_t ids[52][52][52]{};
  int groups = 0;
};
// Suit equivalence for all 22,100 unordered triples. The lookup is symmetric
// including paired ranks, where sorting by absolute suit would leak suit labels.
inline Index index3() {
  Index index;
  for (int a=0;a<52;++a) for (int b=0;b<a;++b) for (int c=0;c<b;++c) {
    if (index.ids[a][b][c]) continue;
    int id = ++index.groups;
    int perm[] = {0,1,2,3};
    do {
      int cards[] = {(a&~3)|perm[a&3],(b&~3)|perm[b&3],(c&~3)|perm[c&3]};
      for (int i=0;i<3;i++) for(int j=0;j<3;j++) if(i!=j)
        index.ids[cards[i]][cards[j]][cards[3-i-j]] = id;
    } while (std::next_permutation(perm,perm+4));
  }
  return index;
}
struct Deal { int cards[10]; };
struct State {
  int paid[2]{1,2};
  int street=0, who=0, moves=0, raises=0;
  int exposed[2]{-1,-1}; // in public order (seat 1, then seat 0)
  int result=0; // seat 0 net, street 6 = showdown, 7 = fold
};
struct Menu {
  int id=-1, n=0, action[4]{};
  // action = -1 for fold, 0 for call/check, or a total commitment.
  // Discard stages instead use the index in the original triplet.
};
struct Policy { double p[4]{}, base[4]{}; };
struct Delta { double regret[4]{}, avg[4]{}, value[4]{}, count[4]{}; };

#if defined(RIFFLE_TARGET)
#pragma omp declare target
#endif
inline u64 mix(u64 x) {
  x = (x^(x>>30))*0xbf58476d1ce4e5b9ULL;
  x = (x^(x>>27))*0x94d049bb133111ebULL;
  return x^(x>>31);
}
// Derive the start of the stream from the run key. Adjacent run keys
// should not replay one another shifted by one deal. The separate upper
// half of the counter space is available to the paired evaluation harness.
inline u64 trainSeed(u64 seed, u64 hand) {
  return mix((mix(seed) & 0x3fffffffffffffffULL) + hand + 1);
}
inline Deal deal(Random& rng) {
  Deal d;
  u64 used=0;
  for (int& c : d.cards) c=rng.draw(used);
  return d;
}
inline int potBin(int x) {
  return (x>=5)+(x>=13)+(x>=40)+(x>=130);
}
inline int boardCard(const Deal& d, const State& s, int j) {
  return j<2?d.cards[6+j] : j<4?s.exposed[j-2]:d.cards[4+j];
}
inline int showdown(const Deal& d, const State& s) {
  Cards board;
  for(int j=0;j<6;++j) board.add(boardCard(d,s,j));
  auto a=board, b=board;
  for(int i=0;i<3;++i) { a.add(d.cards[i]); b.add(d.cards[i+3]); }
  int x=a.rank(), y=b.rank();
  return ((x>y)-(x<y))*s.paid[0];
}
inline int discardBucket(const int* h, const Deal& d, const State& s, int* order) {
  // Rank the three options by the danger of handing that card to the other
  // player. The discarded card stays usable by its owner.
  int danger[3], top=0, pair=0;
  unsigned ranks=0;
  int ns[4]{};
  for (int j=0;j<1+s.street;++j) {
    int c=boardCard(d,s,j);
    ranks|=1u<<(c>>2);
    ns[c&3]++;
  }
  for(int i=0;i<3;++i) {
    int r=h[i]>>2;
    bool hits=(ranks>>r)&1;
    int neighbours=__builtin_popcount(ranks & ((0x1fu<<r)>>2));
    danger[i]=r*2+hits*32+ns[h[i]&3]*6+neighbours*3;
    top=std::max(top,r);
    pair+=hits+((h[i]>>2)==(h[(i+1)%3]>>2));
    order[i]=i;
  }
  for(int j=1;j<3;j++) for(int k=j;k>0;--k)
    if (danger[order[k]]<danger[order[k-1]]) std::swap(order[k],order[k-1]);
  const int lo=danger[order[0]], mid=danger[order[1]], hi=danger[order[2]];
  return (((std::min(pair,2)*2+(top>=10))*4+std::min(lo/8,3))*4+
              std::min((mid-lo)/4,3))*2+(hi-mid>=10);
}
inline int madeBucket(const int* h, const Deal& d, const State& s) {
  Cards pub;
  for(int j=0;j<s.street+1;j++) pub.add(boardCard(d,s,j));
  Cards all=pub;
  for(int i=0;i<3;i++) all.add(h[i]);
  // A four-card public prefix has no five-card kicker. Only its category
  // is used until the river. Avoid calling the five-card scorer on it.
  int x=all.rank(), y=0;
  if (s.street==3) {
    auto a=pub.suits[0], b=pub.suits[1], c=pub.suits[2], f=pub.suits[3];
    unsigned triples=(a&b&(c|f))|(c&f&(a|b));
    int distinct=__builtin_popcount(a|b|c|f);
    y=(distinct==1 ? 7 : triples ? 3 : 4-distinct)<<20;
  } else y=pub.rank();
  int cat=x>>20, bcat=y>>20;
  int highPrivate=0, over=0;
  unsigned mask=pub.suits[0]|pub.suits[1]|pub.suits[2]|pub.suits[3];
  int top=high(mask);
  for(int i=0;i<3;i++) if(!(pub.suits[h[i]&3]&(1u<<(h[i]>>2)))) {
    highPrivate=std::max(highPrivate,h[i]>>2);
    over+=(h[i]>>2)>top;
  }
  int strength;
  if (s.street==5 && x==y) strength=0;
  else if(cat==bcat) strength=1+(highPrivate>=9)+(over!=0);
  else if(cat==1) strength=4+((x>>12&15)>=top);
  else if(cat==2) strength=6+(bcat==0);
  else if(cat==3) strength=8;
  else strength=9+(cat>=5)+(cat>=6);
  bool flush=false, straight=false;
  if(s.street<5) {
    for(int i=0;i<4;++i)
      if(__builtin_popcount(all.suits[i])==4 && all.suits[i]!=pub.suits[i]) flush=true;
    unsigned m=all.suits[0]|all.suits[1]|all.suits[2]|all.suits[3];
    unsigned t=(m<<1)|(m>>12);
    for(int k=0;k<=9;++k) straight|=__builtin_popcount((t>>k)&31)>=4;
  } else {
    flush=highPrivate>=11;
    straight=over!=0;
  }
  return strength*8+4*(bcat>=1)+2*flush+straight;
}
inline Menu menu(const Deal& d, const State& s, const Index& idx) {
  Menu m;
  int a=s.who, x=s.paid[a], y=s.paid[1-a];
  const int* h=d.cards+3*a;
  if(s.street==1 || s.street==2) {
    m.n=3;
    m.id=TOSS0+((s.street-1)*POT+potBin(y))*DISC+discardBucket(h,d,s,m.action);
    return m;
  }
  int due=y-x;
  if (due) m.action[m.n++]=-1;
  m.action[m.n++]=0;
  if (s.raises<2 && y<STACK) {
    if (!due || !s.moves) {
      int half=y+std::max(y,std::max(2,due));
      if (half<STACK && m.n<3) m.action[m.n++]=half;
    }
    int full=y+2*y;
    if (full<STACK && m.n<3) m.action[m.n++]=full;
    m.action[m.n++]=STACK;
  }
  // Preserve action identities, including truncated raises at high SPR cost.
  int kind=!due ? m.n-2 : (m.n==2 ? (y==STACK?3:4) :
              (m.n==3?5:(!s.moves?6:7)));
  int loc=kind+KINDS*a;
  if(s.street==0) m.id=loc*PREF+idx.ids[h[0]][h[1]][h[2]]-1;
  else m.id=POST0+(((s.street-3)*POT+potBin(y))*2*KINDS+loc)*MADE+madeBucket(h,d,s);
  return m;
}
inline void act(State& s, const Deal& d, int action) {
  int a=s.who, b=1-a;
  if(s.street==1 || s.street==2) {
    s.exposed[s.street-1]=d.cards[3*a+action];
    ++s.street;
    s.who=b;
    if (s.street==3 && s.paid[0]==STACK) s.street=6;
    return;
  }
  if (action==-1) {
    s.result=(a?1:-1)*s.paid[a];
    s.street=7;
    return;
  }
  s.who=b;
  if (action) {
    s.paid[a]=action;
    ++s.moves;
    ++s.raises;
    return;
  }
  s.paid[a]=s.paid[b];
  if (++s.moves==1) return;
  ++s.street;
  s.who=1;
  s.moves=s.raises=0;
  if(s.street>=3 && s.paid[0]==STACK) s.street=6;
}
#if defined(RIFFLE_TARGET)
#pragma omp end declare target
#endif
} // namespace toss
