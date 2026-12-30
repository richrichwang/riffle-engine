#include "game.hpp"
#include <cassert>
#include <iostream>
#include <numeric>

using namespace preflop;

static bool legal(const State& s, const Config& g, int a) {
  auto menu = s.menu(g);
  return std::find(menu.begin(),menu.end(),a) != menu.end();
}
static State step(const State& s, const Config& g, int action) {
  assert(legal(s,g,action));
  return s.after(g,action);
}

static void rules() {
  Config g;
  g.n=4; g.stacks={8,10,50,50}; g.cap=5; g.sizes={3,6,8,11,14,16};
  State s(g);
  assert(s.actor == 2 && !legal(s,g,3) && legal(s,g,6));
  s=step(s,g,6); // full raise +4
  s=step(s,g,0);
  s=step(s,g,8); // short SB jam
  s=step(s,g,10); // second short raise
  assert(s.actor==2 && s.increment==4 && legal(s,g,14) && !legal(s,g,11));
  s=step(s,g,14); s=step(s,g,0);
  assert(s.actor<0 && s.paid==Chips({8,10,14,14}));
  g.stacks[1]=50;
  s=State(g);
  for (int a : {6,0,8,0}) s=step(s,g,a);
  assert(s.actor==2 && !legal(s,g,14) && !legal(s,g,50)); // only one short shove
  s=step(s,g,0); assert(s.actor==3 && !legal(s,g,50));
  s=step(s,g,-1); assert(s.actor<0);
  s=State(g);
  for (int a : {-1,-1,0}) s=step(s,g,a);
  assert(s.actor==1 && !legal(s,g,-1) && s.label(0)=="X" && legal(s,g,6));
  s=step(s,g,0); assert(s.actor<0);
  g.n=2; g.stacks={40,1}; s=State(g);
  assert(s.actor<0); // SB already matches a short all-in BB.
  g.stacks={40,2}; s=State(g);
  assert(s.actor==0 && s.menu(g)==std::vector<int>({-1,0}));
  assert(step(s,g,0).actor<0);
}

static void settlement() {
  // Equal best pair in main pot, second player scoops the contested side
  // pot. Player 3 receives the last 20 chips as an unmatched overbet.
  Terminal hand({10,20,40,20},7,4);
  Chips scores={7,7,1,9};
  assert(hand.payoff(0,scores)==10);
  assert(hand.payoff(1,scores)==30);
  assert(hand.payoff(2,scores)==-20);
  assert(hand.payoff(3,scores)==-20);
  Terminal folded({6,2,1},1,3);
  assert(folded.payoff(0,{0,10,10})==3);
  Terminal split({11,11,11,5},7,4);
  assert(std::abs(split.payoff(0,{5,5,5,9})-5./3)<1e-12);
}

static void fuzz() {
  Rng rng{135};
  int deeper=0;
  for (int trial=0; trial<30000; ++trial) {
    Config g;
    g.n=2+rng.next()%8; g.cap=rng.next()%6; g.sizes={4,6,8,15,25};
    Chips ranks{};
    for (int p=0;p<g.n;++p) {
      g.stacks[p]=1+rng.next()%40;
      ranks[p]=rng.next()%5;
    }
    State s(g);
    for (int k=0; s.actor>=0; ++k) {
      assert(k<=g.n*(g.cap+1));
      auto menu=s.menu(g);
      assert(std::is_sorted(menu.begin(),menu.end()));
      assert(std::adjacent_find(menu.begin(),menu.end())==menu.end());
      for (int a:menu) if (a>0) {
        assert(a>s.top && a<=g.stacks[s.actor]);
        assert(a-s.top>=s.increment || a==g.stacks[s.actor]);
      }
      s=step(s,g,menu[rng.next()%menu.size()]);
    }
    auto result=Terminal(s.paid,s.live,g.n);
    deeper+=result.pots.size()>2;
    // Reference distributes each chip depth individually.
    Values ref{};
    for (int level=1;level<=40;++level) {
      int pot=0, best=-1, winners=0;
      for (int p=0;p<g.n;++p) if (s.paid[p]>=level) {
        ++pot;
        if ((s.live&bit(p)) && ranks[p]>=best) {
          if (ranks[p]>best) winners=0;
          winners|=bit(p); best=ranks[p];
        }
      }
      if (pot) assert(winners);
      for (int p=0;p<g.n;++p) if (winners&bit(p)) ref[p]+=double(pot)/count(winners);
    }
    double total=0;
    for (int p=0;p<g.n;++p) {
      assert(std::abs(result.payoff(p,ranks)-(ref[p]-s.paid[p]))<1e-9);
      assert(s.paid[p]<=g.stacks[p]);
      total+=result.payoff(p,ranks);
    }
    assert(std::abs(total)<1e-9);
  }
  assert(deeper>100);
}

static void blocker() {
  Dealer dealer;
  dealer.ranges[0].add(0,1,0,1);
  dealer.ranges[0].add(2,3,1,.5);
  dealer.ranges[1].add(0,4,0,.5);
  dealer.ranges[1].add(5,6,1,1);
  int count[4]{};
  Rng rng{112233};
  for (int i=0;i<70000;++i) {
    auto d=dealer.draw(rng,2);
    uint64_t used=0;
    for (int j=0;j<2;++j) for (int c:d.hole[j]) used|=uint64_t(1)<<c;
    for (int c:d.board) used|=uint64_t(1)<<c;
    assert(__builtin_popcountll(used)==9);
    ++count[2*d.bucket[0]+d.bucket[1]];
  }
  // Joint legal product weights are 0, 1, .25, .5.
  assert(count[0]==0 && std::abs(count[1]-40000)<650);
  assert(std::abs(count[2]-10000)<650 && std::abs(count[3]-20000)<650);
}

static void mixedDeal() {
  Dealer dealer;
  dealer.ranges[1].add(0,1,0,1);
  dealer.ranges[1].add(0,2,1,.25);
  for (int a=0;a<52;++a) for (int b=a+1;b<52;++b) {
    dealer.ranges[0].add(a,b,(a+b)%100,1);
    dealer.ranges[2].add(a,b,(b-a)%100,1);
  }
  Rng rng{909};
  int low=0;
  for (int i=0;i<20000;++i) {
    auto d=dealer.draw(rng,3);
    low+=d.bucket[1]==1;
    uint64_t used=0;
    for(int j=0;j<3;++j) for(int c:d.hole[j]) used|=uint64_t(1)<<c;
    for(int c:d.board) used|=uint64_t(1)<<c;
    assert(__builtin_popcountll(used)==11);
    assert(d.bucket[0]==(d.hole[0][0]+d.hole[0][1])%100);
    assert(d.bucket[2]==(d.hole[2][1]-d.hole[2][0])%100);
  }
  assert(std::abs(low-4000)<300 && dealer.attempts==20000);
}

int main() {
  rules();
  settlement();
  fuzz();
  blocker(); mixedDeal();
  std::cout << "Preflop rules, pots, 30000 random traces, 90000 weighted deals passed\n";
}
