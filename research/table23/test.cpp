#include "solver.hpp"
#include <cassert>
#include <iostream>
#ifdef NDEBUG
#error "This test requires assertions"
#endif
using namespace table23;
bool close(double a,double b) { return std::abs(a-b)<1e-7; }
bool has(const std::vector<int>& z,int a) {return std::find(z.begin(),z.end(),a)!=z.end();}
Game game(int n,int chips=80) {
  Game g;
  g.core.n=n;
  g.core.stacks.fill(chips);
  g.menus[0].sizes={4,6,12,30};
  for(int i=1;i<4;++i) {g.menus[i].sizes={0.5,1};g.menus[i].cap=4;}
  return g;
}
int main() {
  {
    // Same menu but different pot or seat must never pool. A short all-in
    // can contest only the portion up to its stack.
    auto g=game(4);
    auto s=g.start();
    Deal d{};
    d.hole[2][0]=4; d.hole[2][1]=50;
    d.hole[3][0]=5; d.hole[3][1]=51;
    auto m=g.actions(s,0);
    auto k=poolKey(g,s,0,d,m);
    auto b=s;
    b.actor=3;
    assert(poolKey(g,b,0,d,m)!=k);
    b=s;b.paid[0]++;
    assert(poolKey(g,b,0,d,m)!=k);
    b=s;b.paid[0]--;b.paid[2]++;
    assert(poolKey(g,b,0,d,m)!=k);
    m.back()--;
    assert(poolKey(g,s,0,d,m)!=k);
    d.board[4]=37;d.hole[0][1]=18;
    assert(poolKey(g,s,0,d,g.actions(s,0))==k);
    g.core.stacks[2]=5;
    b=s;b.paid[3]=30;b.top=30;
    // Call costs 5 and final eligible pot is 1+2+5+5, raw pot before 33.
    assert(poolKey(g,b,0,d,{-1,0}).find("/5/13/33/-1/0")!=std::string::npos);
    PoolRow row;
    row.observe({-2,8,0},3);
    row.observe({2,4,0},3);
    assert(row.samples==2 && close(row.policy(3)[1],1));
  }
  {
    // HU button first before the flop, BB first thereafter. Cumulative
    // commitments include antes. Raise sizes add to the pot after calling.
    auto g=game(2);
    g.ante=1;
    auto s=g.start();
    int round=0;
    auto step=[&](int a){assert(has(g.actions(s,round),a));s=g.step(s,round,a);};
    assert(s.actor==0 && g.pot(s)==5 && s.top==3);
    step(5);step(0);
    assert(round==1 && s.actor==1 && g.pot(s)==10);
    step(0);step(10);
    assert(g.actions(s,round)==std::vector<int>({-1,0,20,30,80}));
    step(20);step(0);
    assert(round==2 && s.actor==1 && g.pot(s)==40);
    step(0);step(0);
    assert(round==3 && s.actor==1 && s.top==20);
    step(60);step(-1);
    assert(s.actor==-1 && round==3);
    auto z=Payoffs(g).pay(s,{900,100},round);
    assert(z.chips[0]==-20 && z.chips[1]==20);
  }
  {
    // Two short all-ins can cumulatively reopen a raise to a previous caller.
    auto g=game(4);
    g.core.stacks={8,10,50,50};
    g.menus[0].cap=5;g.menus[0].sizes={6,8,10,11,14};
    auto s=g.start();
    int j=0;
    for(int a:{6,0,8,10}){assert(has(g.actions(s,j),a));s=g.step(s,j,a);}
    assert(s.actor==2 && has(g.actions(s,j),14) && !has(g.actions(s,j),11));
    s=g.step(s,j,0);s=g.step(s,j,0);
    assert(s.actor==2 && j==1);
    s=g.step(s,j,30);s=g.step(s,j,-1);
    assert(s.actor==-1 && count(s.live)==3 && count(s.behind)==1);
    auto z=Payoffs(g).pay(s,{9,8,1,10},j);
    assert(z.chips==Values({24,-4,-10,-10}));
  }
  {
    // Cash rake excludes the uncalled 30 from an overbet.
    auto g=game(3);g.rake=.05;g.rakeCap=100;
    auto s=g.start();s.actor=-1;s.live=1;s.paid={40,10,5};
    auto z=Payoffs(g).pay(s,{1,3,4},0);
    assert(z.fee==0 && z.chips[0]==15);
    z=Payoffs(g).pay(s,{1,3,4},1);
    assert(z.fee==1.25 && z.chips[0]==13.75);
    g.rakeCap=.4;
    z=Payoffs(g).pay(s,{1,3,4},1);
    assert(close(z.fee,.4) && close(z.chips[0],14.6));
    // Preflop all-ins that see a runout pay the fee.
    s.live=7;z=Payoffs(g).pay(s,{1,3,4},0);
    assert(close(z.fee,.4));
  }
  {
    // Main pot to short stack. The next stack knocks out the covering
    // player of the main pot by winning the decisive side pot.
    auto g=game(3);g.tournament=true;g.prizes={100,50,0};g.bounty={7,9,11};
    g.core.stacks={10,20,30};
    auto s=g.start();s.paid=g.core.stacks;s.actor=-1;
    auto z=Payoffs(g).pay(s,{4,1,2},0);
    assert(z.chips==Values({20,-20,0}));
    assert(z.award==Values({0,0,9}));
    assert(close(std::accumulate(z.utility.begin(),z.utility.end(),0.),9));
    // Two players bust. The deeper stack gets second.
    z=Payoffs(g).pay(s,{2,1,3},0);
    assert(z.award[2]==16);
    auto before=Payoffs(g).prior;
    assert(close(z.utility[0],-before[0]) && close(z.utility[1],50-before[1]));
    // Same starting stack ties on elimination.
    g.core.stacks={20,20,20};s.paid=g.core.stacks;
    z=Payoffs(g).pay(s,{2,1,3},0);
    assert(close(z.utility[0],-25) && close(z.utility[1],-25));
    // Split the bounty if two hands tie for the last layer.
    z=Payoffs(g).pay(s,{3,1,3},0);
    assert(close(z.award[0],4.5)&&close(z.award[2],4.5));
  }
  {
    // Compare the ICM subset DP to all finish permutations.
    Rng r{19173};
    for(int n=2;n<=7;++n) {
      auto g=game(n);g.tournament=true;
      Values chips{},reference{};
      std::vector<int> order;
      double pool=0;
      for(int p=0;p<n;++p) {
        chips[p]=1+r.next()%120;
        pool+=chips[p];
        g.prizes[p]=1.+(n-p)*(n-p);
        order.push_back(p);
      }
      do {
        double prob=1,bank=pool;
        for(int q:order){prob*=chips[q]/bank;bank-=chips[q];}
        for(int pos=0;pos<n;++pos) reference[order[pos]]+=prob*g.prizes[pos];
      } while(std::next_permutation(order.begin(),order.end()));
      auto exact=icm(g,chips);
      for(int p=0;p<n;++p) assert(close(exact[p],reference[p]));
    }
  }
  {
    // Available information must be independent of future boards and
    // opponents' cards. Verify both encodings.
    Deal a{};
    a.hole[1][0]=48;a.hole[1][1]=49;
    for(int i=0;i<5;++i) a.board[i]=i*9;
    auto b=a;
    b.hole[0][0]=1;b.hole[0][1]=3;b.board[3]=41;b.board[4]=47;
    auto g=game(3);
    for(bool e:{true,false}) {
      g.exact=e;
      for(int j:{0,1}) assert(observation(g,a,1,j)==observation(g,b,1,j));
    }
  }
  {
    // Enumerate every chip level independently. Compare real settlements
    // including side pots, short blind posts, ante all-ins and split pots.
    Rng r{40412};
    int river=0,more=0;
    for(int t=0;t<50000;++t) {
      int n=2+r.next()%8;
      auto g=game(n);
      g.ante=r.next()%4;g.menus[0].cap=r.next()%5;
      Chips ranks{};
      for(int p=0;p<n;++p){g.core.stacks[p]=1+r.next()%60;ranks[p]=r.next()%4;}
      if(t%4==0){g.street=1;g.board={0,3,51};g.deadPot=11;g.ante=0;}
      auto s=g.start();
      int j=g.street;
      for(int k=0;s.actor>=0;++k) {
        assert(k<4*9*9);
        auto menu=g.actions(s,j);
        assert(!menu.empty() && std::is_sorted(menu.begin(),menu.end()));
        assert(std::adjacent_find(menu.begin(),menu.end())==menu.end());
        for(int action:menu)if(action>0) {
          assert(action>s.top && action<=g.core.stacks[s.actor]);
          assert(action==g.core.stacks[s.actor] || action-s.top>=s.increment);
        }
        int a=menu[r.next()%menu.size()];
        if(r.uniform()<.42) a=0;
        s=g.step(s,j,a);
        for(int p=0;p<n;++p) assert(s.paid[p]<=g.core.stacks[p]);
      }
      river+=j==3;
      more+=count(s.live)>=3 && j==3;
      auto z=Payoffs(g).pay(s,ranks,j);
      Values ref{};
      for(int p=0;p<n;++p)ref[p]=-s.paid[p];
      for(int level=0;level<=60;++level) {
        int total=0,winning=0,best=-1;
        for(int p=0;p<n;++p)if(level<=s.paid[p]) {
          ++total;
          if(s.live&bit(p)) {
            if(ranks[p]>best){winning=0;best=ranks[p];}
            if(ranks[p]==best) winning|=bit(p);
          }
        }
        if(!level)total=g.deadPot;
        if(!total)continue;
        assert(winning);
        for(int p=0;p<n;++p)if(winning&bit(p))ref[p]+=double(total)/count(winning);
      }
      for(int p=0;p<n;++p) assert(close(z.chips[p],ref[p]));
    }
    std::cout<<"50000 random hands, "<<river<<" reached river betting, "<<more<<" finished there with 3+ live seats\n";
    assert(more>500);
  }
}
