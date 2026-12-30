#pragma once
#include "../preflop22/game.hpp"
#include <numeric>

// One hand, including all betting streets. Chip quantities in State include
// all prior streets and antes. The player order stays SB, BB, UTG ... BTN.
namespace table23 {
using namespace preflop;
constexpr int cardsOn[] = {0,3,4,5};

struct Menu {
  int cap = 2;
  int checkOnly = 0;
  bool jam = true;
  // Preflop uses total live investment excluding the ante. Postflop
  // uses fractions of the pot after calling for the additional raise.
  std::vector<double> sizes;
};

struct Game {
  Config core;
  int ante = 0;
  int street = 0;
  int deadPot = 0;
  std::array<int,5> board{};
  Menu menus[4];
  double rake = 0, rakeCap = 0;
  bool noFlopNoDrop = true;
  Values prizes{}, bounty{};
  bool tournament = false;
  bool exact = false;
  void validate() const {
    core.validate();
    require(street>=0 && street<=3 && ante>=0 && ante<=1000000,"invalid street or ante");
    require(deadPot>=0 && deadPot<=10000000 && (street==0 ? !deadPot : deadPot>0 && !ante),
            "require a starting pot only for postflop, ante only for preflop");
    uint64_t seen=0;
    for(int i=0;i<cardsOn[street];++i) {
      int c=board[i];
      require(c>=0 && c<52 && !(seen&(1ULL<<c)),"invalid board");
      seen|=1ULL<<c;
    }
    for(int j=0;j<4;++j) {
      auto& m=menus[j];
      require(m.cap>=0 && m.cap<=8 && m.sizes.size()<=8 && m.checkOnly>=0 && m.checkOnly<(1<<core.n),"invalid action cap");
      double prev=0;
      for(double z:m.sizes) {
        require(z>prev && (j==0 ? z<=1000000 && z==std::floor(z) : z<=20),
                "invalid sizes or order");
        prev=z;
      }
    }
    require(rake>=0 && rake<1 && rakeCap>=0 && rakeCap<=10000000,"invalid rake");
    if(tournament) {
      require(street==0 && !rake && !rakeCap && prizes[0]>0,"ICM needs original stacks, prizes and zero rake");
      for(int p=0;p<core.n;++p)
        require(prizes[p]>=0 && prizes[p]<=1e9 && (!p || prizes[p]<=prizes[p-1]) &&
                bounty[p]>=0 && bounty[p]<=1e9,"invalid prizes or knockout awards");
    }
  }
  State start() const {
    State s(core);
    s.paid.fill(0);
    s.pending=s.behind=s.live;
    s.top=street ? 0 : ante+core.bb;
    for(int p=0;p<core.n;++p) {
      if(!street) s.paid[p]=std::min(core.stacks[p],ante+(p==0?core.sb:p==1?core.bb:0));
      if(s.paid[p]==core.stacks[p]) s.behind&=~bit(p);
    }
    s.advance(street ? int(core.n==2) : 2%core.n,core.n);
    return s;
  }
  int pot(const State& s) const {
    return std::accumulate(s.paid.begin(),s.paid.end(),deadPot);
  }
  std::vector<int> actions(const State& s,int round) const {
    auto& m=menus[round];
    if(round && s.actor>=0 && !s.raises && (m.checkOnly&bit(s.actor))) return {0};
    Config g=core;
    g.sizes.clear();
    g.shove=m.jam;
    g.cap=m.cap;
    if(s.actor>=0 && s.raises<m.cap && count(s.behind)>=2) {
      int afterCall=pot(s)+s.top-s.paid[s.actor];
      for(double size:m.sizes) {
        int price=round ? s.top+int(std::llround(size*afterCall)) : int(size)+ante;
        if(g.sizes.empty() || price>g.sizes.back()) g.sizes.push_back(price);
      }
    }
    return s.menu(g);
  }
  // When a street closes, any surviving players with chips behind must have
  // matched the highest price. All-ins cannot be asked to act again.
  State step(const State& s,int& round,int action) const {
    State u=s.after(core,action);
    if(u.actor<0 && count(u.live)>1 && count(u.behind)>1 && round<3) {
      ++round;
      u.pending=u.behind;
      u.lastPrice.fill(-1);
      u.raises=0;
      u.increment=core.bb;
      u.top=u.paid[__builtin_ctz(unsigned(u.behind))];
      for(int p=0;p<core.n;++p) if(u.behind&bit(p))
        require(u.paid[p]==u.top,"inconsistent street closure");
      u.advance(core.n==2?1:0,core.n);
    }
    return u;
  }
};

struct BoardDealer : Dealer {
  Deal draw(Rng& rng,const Game& g) {
    if(!g.street) return Dealer::draw(rng,g.core.n);
    Deal d;
    uint64_t used=0;
    for(int j=0;j<cardsOn[g.street];++j) {
      d.board[j]=g.board[j];
      used|=1ULL<<d.board[j];
    }
    for(int tries=0;tries<100000;++tries) {
      ++attempts;
      uint64_t dead=used;
      int p=0;
      for(;p<g.core.n;++p) {
        auto h=ranges[p].sample(rng);
        auto mask=(1ULL<<h.a)|(1ULL<<h.b);
        if(mask&dead) break;
        dead|=mask;
        d.hole[p][0]=h.a;
        d.hole[p][1]=h.b;
      }
      if(p!=g.core.n) continue;
      for(int j=cardsOn[g.street];j<5;++j) d.board[j]=rng.card(dead);
      for(int j=0;j<g.core.n;++j) {
        int a[7]={d.hole[j][0],d.hole[j][1]};
        std::copy(d.board,d.board+5,a+2);
        d.ranks[j]=hand_rank(a,7);
      }
      return d;
    }
    throw std::runtime_error("no compatible deal after 100000 attempts");
  }
};

// Independent chip model. dp[mask] is the probability that exactly the
// survivors in mask have already finished ahead of the rest, in any order.
// Players eliminated together rank by their pre-hand stacks, splitting ties.
inline Values icm(const Game& g,const Values& remaining) {
  int in=0,n=g.core.n;
  Values out{};
  double dp[1<<seats]{};
  dp[0]=1;
  for(int p=0;p<n;++p) if(remaining[p]>0) in|=bit(p);
  require(in!=0,"nobody survived");
  for(int mask=0;mask<in;++mask) if(dp[mask]>0) {
    int pool=in&~mask;
    double denom=0;
    for(int m=pool;m;m&=m-1) denom+=remaining[__builtin_ctz(unsigned(m))];
    for(int m=pool;m;m&=m-1) {
      int p=__builtin_ctz(unsigned(m));
      double prob=dp[mask]*remaining[p]/denom;
      dp[mask|bit(p)]+=prob;
      out[p]+=g.prizes[count(mask)]*prob;
    }
  }
  for(int p=0;p<n;++p) if(!(in&bit(p))) {
    int ahead=count(in),tied=0;
    for(int q=0;q<n;++q) if(!(in&bit(q))) {
      ahead+=g.core.stacks[q]>g.core.stacks[p];
      tied+=g.core.stacks[q]==g.core.stacks[p];
    }
    for(int j=0;j<tied;++j) out[p]+=g.prizes[ahead+j]/tied;
  }
  return out;
}

struct Settlement {
  Values chips{},award{},utility{};
  double fee=0;
};

struct Payoffs {
  const Game& g;
  Values prior{};
  explicit Payoffs(const Game& cfg):g(cfg) {
    g.validate();
    if(g.tournament) {
      Values before{};
      for(int p=0;p<g.core.n;++p) before[p]=g.core.stacks[p];
      prior=icm(g,before);
    }
  }
  Settlement pay(const State& s,const Chips& ranks,int round) const {
    int n=g.core.n,matched=0;
    const bool flop=round>0 || count(s.live)>1;
    struct Layer { int amount,eligible; };
    Layer pots[seats+1];
    int layers=0,prev=0;
    // The highest contested layer of a busted player identifies the hand
    // that knocked them out. A covering player can lose a lower side pot.
    int last[seats]{},winners[seats+1]{};
    Settlement z;
    for(int p=0;p<n;++p) z.chips[p]=-s.paid[p];
    if(g.deadPot) { pots[layers++]={g.deadPot,s.live};matched=g.deadPot; }
    for(;;) {
      int next=1000001,contributors=0;
      for(int p=0;p<n;++p) if(s.paid[p]>prev) {
        next=std::min(next,s.paid[p]);
        contributors|=bit(p);
      }
      if(!contributors) break;
      int amount=(next-prev)*count(contributors);
      if(count(contributors)==1) {
        // Uncalled chips are never raked, including a fold to a shove.
        z.chips[__builtin_ctz(unsigned(contributors))]+=amount;
      } else {
        int pool=s.live&contributors;
        require(pool!=0,"empty side pot");
        for(int m=pool;m;m&=m-1) last[__builtin_ctz(unsigned(m))]=layers;
        pots[layers++]={amount,pool};
        matched+=amount;
      }
      prev=next;
    }
    if(!g.noFlopNoDrop || flop) z.fee=std::min(g.rakeCap,g.rake*matched);
    for(int j=0;j<layers;++j) {
      int best=-1;
      for(int m=pots[j].eligible;m;m&=m-1) {
        int p=__builtin_ctz(unsigned(m));
        if(ranks[p]>best) { winners[j]=0; best=ranks[p]; }
        if(ranks[p]==best) winners[j]|=bit(p);
      }
      double share=pots[j].amount*(1-z.fee/matched)/count(winners[j]);
      for(int m=winners[j];m;m&=m-1) z.chips[__builtin_ctz(unsigned(m))]+=share;
    }
    z.utility=z.chips;
    if(g.tournament) {
      Values remaining{};
      for(int p=0;p<n;++p) {
        remaining[p]=g.core.stacks[p]+z.chips[p];
        if(!remaining[p] && g.bounty[p]) {
          int won=winners[last[p]];
          require(won!=0,"no knockout recipient");
          for(int m=won;m;m&=m-1) z.award[__builtin_ctz(unsigned(m))]+=g.bounty[p]/count(won);
        }
      }
      auto money=icm(g,remaining);
      for(int p=0;p<n;++p) z.utility[p]=money[p]-prior[p]+z.award[p];
    }
    return z;
  }
};
} // namespace table23
